"""Pre-trained PPE detection for uploaded images and sampled video frames."""

import base64
from io import BytesIO
import os
from pathlib import Path
import threading
import time
import uuid

import cv2
from huggingface_hub import hf_hub_download
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from ..config import settings

UPLOAD_DIR = settings.uploads_dir
EVIDENCE_DIR = UPLOAD_DIR / "evidence"
EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)

MODEL_REPO = "infra-intelligence/ppe-rfdetr-small"
MODEL_REVISION = "9e01a6f2b8d434df6ca9c664711eb0d07e18c076"
DETECTOR_FILENAME = "ppe_rfdetr_small_v1.onnx"
HELMET_CLASSIFIER_FILENAME = "ppe_head_cls_v1.onnx"
DETECTION_CLASSES = {0: "person", 1: "head", 2: "vest"}
SUPPORTED_PPE_CODES = {"helmet", "vest"}
DETECTOR_SIZE = 512
DETECTION_FLOOR = 0.05
PERSON_THRESHOLD = 0.4
PART_THRESHOLD = 0.3
HELMET_OFF_THRESHOLD = 0.4
HELMET_ON_THRESHOLD = 0.6
HEAD_CROP_SIZE = 224
HEAD_CROP_MARGIN = 0.15


class SafetyDetectionEngine:
    """Runs the pinned RF-DETR PPE detector and helmet classifier on CPU."""

    def __init__(self):
        self._detector_session = None
        self._helmet_session = None
        self._model_lock = threading.Lock()

    def _model_path(self, filename: str, env_name: str) -> str:
        configured_path = os.environ.get(env_name)
        if configured_path:
            path = Path(configured_path).expanduser()
            if not path.is_file():
                raise FileNotFoundError(f"{env_name} points to a missing model file: {path}")
            return str(path)

        cache_dir = os.environ.get("AISAFEGUARD_MODEL_CACHE")
        return hf_hub_download(
            repo_id=MODEL_REPO,
            filename=filename,
            revision=MODEL_REVISION,
            cache_dir=cache_dir,
        )

    def _get_sessions(self):
        if self._detector_session is not None and self._helmet_session is not None:
            return self._detector_session, self._helmet_session

        with self._model_lock:
            if self._detector_session is not None and self._helmet_session is not None:
                return self._detector_session, self._helmet_session

            try:
                options = ort.SessionOptions()
                options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                options.intra_op_num_threads = max(1, min(4, os.cpu_count() or 1))
                options.inter_op_num_threads = 1

                detector_path = self._model_path(
                    DETECTOR_FILENAME, "AISAFEGUARD_PPE_DETECTOR_ONNX"
                )
                helmet_path = self._model_path(
                    HELMET_CLASSIFIER_FILENAME, "AISAFEGUARD_PPE_HELMET_ONNX"
                )
                detector = ort.InferenceSession(
                    detector_path,
                    sess_options=options,
                    providers=["CPUExecutionProvider"],
                )
                helmet = ort.InferenceSession(
                    helmet_path,
                    sess_options=options,
                    providers=["CPUExecutionProvider"],
                )

                if "image" not in {item.name for item in detector.get_inputs()}:
                    raise ValueError("PPE detector model is missing its expected 'image' input.")
                if "dets6" not in {item.name for item in detector.get_outputs()}:
                    raise ValueError("PPE detector model is missing its expected 'dets6' output.")
                if "image" not in {item.name for item in helmet.get_inputs()}:
                    raise ValueError("Helmet classifier model is missing its expected 'image' input.")
                if "p_helmet" not in {item.name for item in helmet.get_outputs()}:
                    raise ValueError("Helmet classifier model is missing its expected 'p_helmet' output.")

                self._detector_session = detector
                self._helmet_session = helmet
            except Exception as exc:
                raise RuntimeError(
                    "Could not load the AISafeguard PPE models. Check internet access or configure "
                    "AISAFEGUARD_PPE_DETECTOR_ONNX and AISAFEGUARD_PPE_HELMET_ONNX with local model paths. "
                    f"Model loading error: {exc}"
                ) from exc

        return self._detector_session, self._helmet_session

    @staticmethod
    def _box_center(box: dict) -> tuple[float, float]:
        return box["x"] + box["w"] / 2, box["y"] + box["h"] / 2

    @staticmethod
    def _inside_person_band(
        point: tuple[float, float],
        person_box: dict,
        top: float,
        bottom: float,
        padding: float = 0.1,
    ) -> bool:
        x, y, width, height = (
            person_box["x"],
            person_box["y"],
            person_box["w"],
            person_box["h"],
        )
        center_x, center_y = point
        return (
            x - padding * width <= center_x <= x + (1 + padding) * width
            and y + top * height - padding * height
            <= center_y
            <= y + bottom * height
        )

    @staticmethod
    def _box_iou(first: dict, second: dict) -> float:
        left = max(first["x"], second["x"])
        top = max(first["y"], second["y"])
        right = min(first["x"] + first["w"], second["x"] + second["w"])
        bottom = min(first["y"] + first["h"], second["y"] + second["h"])
        intersection = max(0, right - left) * max(0, bottom - top)
        union = first["w"] * first["h"] + second["w"] * second["h"] - intersection
        return intersection / union if union > 0 else 0

    @classmethod
    def _suppress_duplicate_boxes(cls, detections: list[dict]) -> list[dict]:
        other_detections = [
            item for item in detections
            if item["label"] not in {"person", "head"}
        ]
        persons = sorted(
            (item for item in detections if item["label"] == "person"),
            key=lambda item: item["confidence"],
            reverse=True,
        )
        unique_persons = []
        for person in persons:
            if all(cls._box_iou(person["box"], kept["box"]) <= 0.5 for kept in unique_persons):
                unique_persons.append(person)
        heads = sorted(
            (item for item in detections if item["label"] == "head"),
            key=lambda item: item["confidence"],
            reverse=True,
        )
        unique_heads = []
        for head in heads:
            if all(cls._box_iou(head["box"], kept["box"]) <= 0.5 for kept in unique_heads):
                unique_heads.append(head)
        return other_detections + unique_persons + unique_heads

    @staticmethod
    def _head_crop(rgb_image: np.ndarray, box: dict) -> np.ndarray:
        image = Image.fromarray(rgb_image)
        side = max(box["w"], box["h"]) * (1 + 2 * HEAD_CROP_MARGIN)
        center_x, center_y = box["x"] + box["w"] / 2, box["y"] + box["h"] / 2
        crop = image.crop((
            int(center_x - side / 2),
            int(center_y - side / 2),
            int(center_x + side / 2),
            int(center_y + side / 2),
        ))
        crop = crop.resize(
            (HEAD_CROP_SIZE, HEAD_CROP_SIZE),
            resample=Image.Resampling.BICUBIC,
        )
        return np.asarray(crop, dtype=np.float32)

    def _run_detector(self, rgb_image: np.ndarray, detector) -> list[dict]:
        image_height, image_width = rgb_image.shape[:2]
        resized = cv2.resize(
            rgb_image,
            (DETECTOR_SIZE, DETECTOR_SIZE),
            interpolation=cv2.INTER_LINEAR,
        ).astype(np.float32)
        model_input = resized.transpose(2, 0, 1)[None, ...]
        rows = detector.run(["dets6"], {"image": model_input})[0][0]

        detections = []
        for x1, y1, x2, y2, confidence, class_id in rows:
            confidence = float(confidence)
            label = DETECTION_CLASSES.get(int(round(float(class_id))))
            if label is None or confidence < DETECTION_FLOOR:
                continue
            threshold = PERSON_THRESHOLD if label == "person" else PART_THRESHOLD
            if confidence < threshold:
                continue

            left = max(0, min(image_width, int(x1 * image_width)))
            top = max(0, min(image_height, int(y1 * image_height)))
            right = max(left, min(image_width, int(x2 * image_width)))
            bottom = max(top, min(image_height, int(y2 * image_height)))
            if right <= left or bottom <= top:
                continue

            detections.append({
                "label": label,
                "box": {
                    "x": left,
                    "y": top,
                    "w": right - left,
                    "h": bottom - top,
                },
                "confidence": confidence,
            })

        return self._suppress_duplicate_boxes(detections)

    def _analyze_frame(
        self,
        rgb_image: np.ndarray,
        required_ppe: set[str] | None = None,
        confidence_threshold: float = 0.5,
    ) -> dict:
        detector, helmet_classifier = self._get_sessions()
        active_required = (
            set(SUPPORTED_PPE_CODES)
            if required_ppe is None
            else {code for code in required_ppe if code in SUPPORTED_PPE_CODES}
        )
        violation_conf_floor = max(0.35, min(0.9, float(confidence_threshold)))
        detections = self._run_detector(rgb_image, detector)
        heads = [item for item in detections if item["label"] == "head"]

        if heads:
            crops = np.stack([
                self._head_crop(rgb_image, item["box"])
                for item in heads
            ])
            for batch_start in range(0, len(crops), 16):
                batch = crops[batch_start:batch_start + 16].transpose(0, 3, 1, 2)
                probabilities = helmet_classifier.run(
                    ["p_helmet"], {"image": batch}
                )[0].reshape(-1)
                for head, probability in zip(
                    heads[batch_start:batch_start + 16], probabilities
                ):
                    head["helmet_probability"] = float(probability)

        persons = [item for item in detections if item["label"] == "person"]
        parts = [
            item for item in detections
            if item["label"] in {"head", "vest"}
        ]
        used_parts = set()
        workers = []

        for index, person in enumerate(
            sorted(persons, key=lambda item: item["box"]["h"], reverse=True),
            start=1,
        ):
            person_box = person["box"]
            matching_heads = [
                (part_index, part)
                for part_index, part in enumerate(parts)
                if part["label"] == "head"
                and part_index not in used_parts
                and self._inside_person_band(
                    self._box_center(part["box"]), person_box, 0.0, 0.35
                )
            ]
            matching_vests = [
                (part_index, part)
                for part_index, part in enumerate(parts)
                if part["label"] == "vest"
                and part_index not in used_parts
                and self._inside_person_band(
                    self._box_center(part["box"]), person_box, 0.15, 0.75
                )
            ]

            head = None
            if matching_heads:
                head_index, head = max(
                    matching_heads, key=lambda match: match[1]["confidence"]
                )
                used_parts.add(head_index)

            vest = None
            if matching_vests:
                vest_index, vest = max(
                    matching_vests, key=lambda match: match[1]["confidence"]
                )
                used_parts.add(vest_index)

            helmet_probability = (
                head.get("helmet_probability") if head is not None else None
            )
            helmet_status = "unknown"
            if helmet_probability is not None:
                if helmet_probability >= HELMET_ON_THRESHOLD:
                    helmet_status = "on"
                elif helmet_probability <= HELMET_OFF_THRESHOLD:
                    helmet_status = "off"
            helmet_confidence = (
                None
                if helmet_status == "unknown"
                else helmet_probability
                if helmet_status == "on"
                else 1 - helmet_probability
            )

            torso_visible = (
                person_box["h"] >= max(60, person_box["w"] * 1.15)
                and person["confidence"] >= 0.5
            )
            if vest is not None:
                vest_status = "on"
                vest_confidence = float(vest["confidence"])
            elif torso_visible:
                vest_status = "off"
                vest_confidence = float(person["confidence"])
            else:
                vest_status = "unknown"
                vest_confidence = None

            detected_ppe = []
            missing_ppe = []
            uncertain_ppe = []

            if helmet_status == "on":
                detected_ppe.append({
                    "code": "helmet",
                    "item": "Helmet",
                    "status": "detected",
                    "confidence": round(helmet_confidence, 3),
                    "box": head["box"],
                })
            elif "helmet" in active_required:
                if (
                    helmet_status == "off"
                    and helmet_confidence is not None
                    and helmet_confidence >= min(0.65, violation_conf_floor)
                ):
                    missing_ppe.append({
                        "code": "helmet",
                        "item": "Helmet",
                        "status": "missing",
                        "severity": "critical",
                        "confidence": round(helmet_confidence, 3),
                        "reason": "The detected head is classified as not wearing a safety helmet.",
                        "box": head["box"],
                    })
                else:
                    uncertain_ppe.append({
                        "code": "helmet",
                        "item": "Helmet",
                        "status": "unknown",
                        "confidence": None,
                        "reason": (
                            "No head detection was available for helmet classification."
                            if helmet_probability is None
                            else "The helmet classifier was not confident enough to determine helmet status."
                        ),
                        "helmet_probability": (
                            round(helmet_probability, 3)
                            if helmet_probability is not None
                            else None
                        ),
                        "box": None,
                    })

            if vest_status == "on":
                detected_ppe.append({
                    "code": "vest",
                    "item": "Safety vest",
                    "status": "detected",
                    "confidence": round(vest_confidence, 3),
                    "box": vest["box"],
                })
            elif "vest" in active_required:
                if vest_status == "off" and vest_confidence >= violation_conf_floor:
                    missing_ppe.append({
                        "code": "vest",
                        "item": "Safety vest",
                        "status": "missing",
                        "severity": "high",
                        "confidence": round(vest_confidence, 3),
                        "reason": "Person torso is visible with no safety vest detected.",
                        "box": person_box,
                    })
                else:
                    uncertain_ppe.append({
                        "code": "vest",
                        "item": "Safety vest",
                        "status": "unknown",
                        "confidence": None,
                        "reason": "Torso is not clearly visible to verify safety vest status.",
                        "box": None,
                    })

            if not active_required:
                compliance_status = "compliant"
            elif missing_ppe:
                compliance_status = "non_compliant"
            elif uncertain_ppe:
                compliance_status = "unknown"
            else:
                compliance_status = "compliant"

            workers.append({
                "worker_index": index,
                "box": person_box,
                "confidence": round(person["confidence"], 3),
                "is_compliant": compliance_status == "compliant",
                "compliance_status": compliance_status,
                "helmet_status": helmet_status,
                "helmet_probability": (
                    round(helmet_probability, 3)
                    if helmet_probability is not None
                    else None
                ),
                "helmet_confidence": (
                    round(helmet_confidence, 3)
                    if helmet_confidence is not None
                    else None
                ),
                "helmet_box": head["box"] if head else None,
                "helmet_detection_confidence": (
                    round(head["confidence"], 3) if head else None
                ),
                "vest_status": vest_status,
                "vest_confidence": round(vest_confidence, 3) if vest_confidence is not None else None,
                "vest_box": vest["box"] if vest else None,
                "detected_ppe": detected_ppe,
                "missing_ppe": missing_ppe,
                "uncertain_ppe": uncertain_ppe,
            })

        return {
            "detections": detections,
            "workers": workers,
            "required_ppe": sorted(active_required),
            "width": int(rgb_image.shape[1]),
            "height": int(rgb_image.shape[0]),
        }

    @staticmethod
    def _serialize_detections(frame_result: dict) -> list[dict]:
        serialized = []
        for detection in frame_result["detections"]:
            item = {
                "label": detection["label"],
                "box": detection["box"],
                "confidence": round(detection["confidence"], 3),
            }
            if detection["label"] == "person":
                worker = next(
                    (
                        person for person in frame_result["workers"]
                        if person["box"] == detection["box"]
                    ),
                    None,
                )
                if worker:
                    item["helmet_status"] = worker["helmet_status"]
                    item["helmet_confidence"] = worker["helmet_confidence"]
                    item["vest_status"] = worker["vest_status"]
                    item["vest_confidence"] = worker["vest_confidence"]
                    item["compliance_status"] = worker["compliance_status"]
                    item["missing_ppe"] = [m["item"] for m in worker["missing_ppe"]]
            elif detection["label"] == "head":
                worker = next(
                    (
                        person for person in frame_result["workers"]
                        if person["helmet_box"] == detection["box"]
                    ),
                    None,
                )
                item["helmet_status"] = worker["helmet_status"] if worker else "unknown"
                item["helmet_confidence"] = (
                    worker["helmet_confidence"] if worker else None
                )
            serialized.append(item)
        return serialized

    @staticmethod
    def _draw_detections(image: np.ndarray, frame_result: dict) -> np.ndarray:
        annotated = image.copy()
        required = set(frame_result.get("required_ppe") or [])
        labels_by_head = {}
        for worker in frame_result["workers"]:
            head_box = worker["helmet_box"]
            if head_box:
                key = (head_box["x"], head_box["y"], head_box["w"], head_box["h"])
                labels_by_head[key] = worker

        for detection in frame_result["detections"]:
            box = detection["box"]
            left, top = box["x"], box["y"]
            right, bottom = left + box["w"], top + box["h"]
            if detection["label"] == "person":
                worker = next(
                    (item for item in frame_result["workers"] if item["box"] is box),
                    None,
                )
                status = worker["compliance_status"] if worker else "unknown"
                if status == "compliant":
                    color = (34, 197, 94)
                elif status == "non_compliant":
                    color = (40, 40, 230)
                else:
                    color = (0, 180, 240)

                tags = []
                if "helmet" in required or (worker and worker["helmet_status"] != "unknown"):
                    h_st = worker["helmet_status"] if worker else "unknown"
                    tags.append("H+" if h_st == "on" else "H-" if h_st == "off" else "H?")
                if "vest" in required or (worker and worker["vest_status"] == "on"):
                    v_st = worker["vest_status"] if worker else "unknown"
                    tags.append("V+" if v_st == "on" else "V-" if v_st == "off" else "V?")
                missing_names = [m["item"] for m in (worker["missing_ppe"] if worker else [])]
                if missing_names:
                    label = f"person {detection['confidence']:.0%} NO {', '.join(missing_names).upper()}"
                else:
                    tag_str = " ".join(tags)
                    label = f"person {detection['confidence']:.0%}" + (f" {tag_str}" if tag_str else "")
            elif detection["label"] == "head":
                key = (box["x"], box["y"], box["w"], box["h"])
                worker = labels_by_head.get(key)
                if worker and worker["helmet_status"] in {"on", "off"}:
                    label = f"head {detection['confidence']:.0%}"
                    color = (34, 197, 94) if worker["helmet_status"] == "on" else (40, 40, 230)
                else:
                    label = f"head {detection['confidence']:.0%}"
                    color = (0, 180, 240)
            else:
                label = f"vest {detection['confidence']:.0%}"
                color = (220, 180, 0)

            cv2.rectangle(annotated, (left, top), (right, bottom), color, 2)
            font_scale = max(0.35, min(0.55, annotated.shape[1] / 1500))
            thickness = 1 if font_scale < 0.55 else 2
            (text_width, text_height), baseline = cv2.getTextSize(
                label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, thickness
            )
            label_top = max(0, top - text_height - baseline - 6)
            label_right = min(annotated.shape[1] - 1, left + text_width + 8)
            cv2.rectangle(
                annotated,
                (left, label_top),
                (label_right, max(top, label_top + text_height + baseline + 6)),
                color,
                -1,
            )
            cv2.putText(
                annotated,
                label,
                (left + 4, max(text_height, label_top + text_height + 2)),
                cv2.FONT_HERSHEY_SIMPLEX,
                font_scale,
                (255, 255, 255),
                thickness,
                cv2.LINE_AA,
            )

        return annotated

    @staticmethod
    def _decode_image(image_bytes: bytes) -> np.ndarray:
        try:
            with Image.open(BytesIO(image_bytes)) as source:
                return np.asarray(
                    ImageOps.exif_transpose(source).convert("RGB")
                )
        except Exception as exc:
            raise ValueError("Unable to decode uploaded image. Invalid format.") from exc

    def analyze_image(
        self,
        image_bytes: bytes,
        file_name: str = "image.jpg",
        required_ppe: set[str] | None = None,
        confidence_threshold: float = 0.5,
    ) -> dict:
        """Analyze a still image and return model detections plus an annotated image."""
        rgb_image = self._decode_image(image_bytes)
        frame_result = self._analyze_frame(
            rgb_image,
            required_ppe=required_ppe,
            confidence_threshold=confidence_threshold,
        )
        annotated = self._draw_detections(rgb_image[:, :, ::-1], frame_result)

        evidence_filename = f"analysis_{uuid.uuid4().hex[:10]}.jpg"
        evidence_filepath = EVIDENCE_DIR / evidence_filename
        if not cv2.imwrite(
            str(evidence_filepath),
            annotated,
            [cv2.IMWRITE_JPEG_QUALITY, 88],
        ):
            raise OSError(f"Could not write annotated evidence image: {evidence_filepath}")

        success, buffer = cv2.imencode(
            ".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 85]
        )
        if not success:
            raise OSError("Could not encode annotated image for the analysis response.")
        annotated_b64 = f"data:image/jpeg;base64,{base64.b64encode(buffer).decode()}"

        workers = frame_result["workers"]
        detections = self._serialize_detections(frame_result)
        violations = []
        for worker in workers:
            for missing in worker["missing_ppe"]:
                violations.append({
                    "worker_index": worker["worker_index"],
                    "code": missing["code"],
                    "item": missing["item"],
                    "severity": missing["severity"],
                    "confidence": missing["confidence"],
                    "description": (
                        f"Person #{worker['worker_index']} is missing required {missing['item'].lower()}."
                    ),
                    "box": worker["box"],
                })
        detected_ppe = [
            item
            for worker in workers
            for item in worker["detected_ppe"]
        ]
        helmet_on = sum(1 for worker in workers if worker["helmet_status"] == "on")
        helmet_off = sum(1 for worker in workers if worker["helmet_status"] == "off")
        helmet_unknown = sum(1 for worker in workers if worker["helmet_status"] == "unknown")
        vest_on = sum(1 for worker in workers if worker["vest_status"] == "on")
        vest_off = sum(1 for worker in workers if worker["vest_status"] == "off")

        compliant_people = sum(1 for worker in workers if worker["compliance_status"] == "compliant")
        non_compliant_people = sum(1 for worker in workers if worker["compliance_status"] == "non_compliant")
        unknown_people = sum(1 for worker in workers if worker["compliance_status"] == "unknown")

        overall_safety_status = (
            "no_people_detected"
            if not workers
            else "unsafe"
            if non_compliant_people
            else "review_required"
            if unknown_people
            else "safe"
        )
        compliance_score = (
            round(compliant_people / len(workers) * 100, 1) if workers else 0.0
        )

        if workers:
            summary = (
                f"Detected {len(workers)} person(s): {compliant_people} compliant, "
                f"{non_compliant_people} with missing required PPE, and {unknown_people} needing review "
                f"(Helmets: {helmet_on} on / {helmet_off} off; Safety vests: {vest_on} detected)."
            )
        else:
            summary = "No people were detected in this image."

        hazards = []
        if any(v["code"] == "helmet" for v in violations):
            hazards.append("Head-injury risk: one or more people were classified without a required safety helmet.")
        if any(v["code"] == "vest" for v in violations):
            hazards.append("Low-visibility risk: one or more people have no safety vest detected on their torso.")

        actions = []
        if violations:
            actions.append("Require missing PPE (helmet / high-visibility vest) before personnel enter or remain in the work area.")
        if unknown_people:
            actions.append("Review any person with unknown PPE status (occluded head or torso) before confirming compliance.")
        if not violations and not unknown_people and workers:
            actions.append("All detected people satisfy the selected PPE requirements.")
        elif not workers:
            actions.append("No personnel detected in the uploaded image.")

        return {
            "file_name": file_name,
            "image_dimensions": {
                "width": frame_result["width"],
                "height": frame_result["height"],
            },
            "required_ppe": frame_result["required_ppe"],
            "summary": summary,
            "people_detected": len(workers),
            "helmets_detected": helmet_on,
            "vests_detected": vest_on,
            "people_wearing_helmets": helmet_on,
            "people_without_helmets": helmet_off,
            "people_without_vests": vest_off,
            "people_helmet_status_unknown": helmet_unknown,
            "overall_safety_status": overall_safety_status,
            "helmet_box_note": (
                "Helmet status is classified from detected head regions and vest status from torso detections; "
                "head boxes show the head region, not an exact helmet outline."
            ),
            "compliant_workers": compliant_people,
            "non_compliant_workers": non_compliant_people,
            "unknown_helmet_status": unknown_people,
            "compliance_score": compliance_score,
            "detected_ppe": detected_ppe,
            "missing_ppe": [v["item"] for v in violations],
            "uncertain_ppe": [
                item
                for worker in workers
                for item in worker["uncertain_ppe"]
            ],
            "violations": violations,
            "potential_hazards": hazards,
            "recommended_actions": actions,
            "workers_detail": workers,
            "detections": detections,
            "annotated_image_url": f"/static/uploads/evidence/{evidence_filename}",
            "annotated_image_base64": annotated_b64,
            "analyzed_at": time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime()),
        }

    def process_video(
        self,
        video_path: str,
        interval_seconds: float = 1.0,
        progress_cb=None,
        required_ppe: set[str] | None = None,
        confidence_threshold: float = 0.5,
    ) -> dict:
        """Analyze sampled video frames and retain their real detection boxes for playback."""
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise ValueError(f"Unable to open video file at {video_path}")

        try:
            fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
            if fps <= 0 or fps > 240:
                fps = 24.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            est_duration = (total_frames / fps) if total_frames > 0 else 0
            # Keep peak CPU bounded on long uploads (cap at ~180 sampled frames)
            effective_interval = max(
                interval_seconds,
                est_duration / 180.0 if est_duration > 180.0 else interval_seconds,
            )
            sample_step = max(1, int(fps * effective_interval))
            frame_idx = 0
            analyzed_frames = 0
            timeline_violations = []
            detections_timeline = []
            max_people_seen = 0
            frame_compliance_scores = []
            known_samples = 0
            unknown_samples = 0

            while True:
                success, frame = cap.read()
                if not success:
                    break

                if frame_idx % sample_step == 0:
                    timestamp = round(frame_idx / fps, 1)
                    timestamp_label = f"{int(timestamp // 60):02d}:{int(timestamp % 60):02d}"
                    rgb_image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    frame_result = self._analyze_frame(
                        rgb_image,
                        required_ppe=required_ppe,
                        confidence_threshold=confidence_threshold,
                    )
                    workers = frame_result["workers"]
                    max_people_seen = max(max_people_seen, len(workers))

                    detections_timeline.append({
                        "seconds": timestamp,
                        "width": frame_result["width"],
                        "height": frame_result["height"],
                        "detections": self._serialize_detections(frame_result),
                    })

                    known = [
                        worker for worker in workers
                        if worker["compliance_status"] in {"compliant", "non_compliant"}
                    ]
                    unknown_samples += sum(
                        1 for worker in workers if worker["compliance_status"] == "unknown"
                    )
                    if known:
                        compliant = sum(
                            1 for worker in known if worker["compliance_status"] == "compliant"
                        )
                        frame_compliance_scores.append(compliant / len(known) * 100)
                        known_samples += len(known)

                    for worker in workers:
                        for missing in worker["missing_ppe"]:
                            existing = next(
                                (
                                    event for event in timeline_violations
                                    if event["worker_id"] == worker["worker_index"]
                                    and event["item"] == missing["item"]
                                    and timestamp - event["end_seconds"] <= 3.5
                                ),
                                None,
                            )
                            if existing:
                                existing["end_seconds"] = timestamp
                                existing["end_time"] = timestamp_label
                                existing["occurrence_count"] += 1
                            else:
                                timeline_violations.append({
                                    "start_time": timestamp_label,
                                    "end_time": timestamp_label,
                                    "start_seconds": timestamp,
                                    "end_seconds": timestamp,
                                    "worker_id": worker["worker_index"],
                                    "item": missing["item"],
                                    "severity": missing["severity"],
                                    "confidence": missing["confidence"],
                                    "occurrence_count": 1,
                                    "label": (
                                        f"Person #{worker['worker_index']} missing {missing['item'].lower()}"
                                    ),
                                })

                    analyzed_frames += 1
                    if progress_cb and total_frames > 0:
                        progress_cb(min(98, int(frame_idx / total_frames * 100)))

                frame_idx += 1

            if frame_idx == 0 or analyzed_frames == 0:
                raise ValueError("The uploaded video contained no readable video frames.")

            duration_seconds = frame_idx / fps
            overall_compliance = (
                round(
                    sum(frame_compliance_scores) / len(frame_compliance_scores),
                    1,
                )
                if known_samples and frame_compliance_scores
                else (100.0 if max_people_seen == 0 or not frame_result.get("required_ppe") else 0.0)
            )
        finally:
            cap.release()

        return {
            "video_duration_seconds": round(duration_seconds, 1),
            "total_frames_analyzed": analyzed_frames,
            "max_simultaneous_workers": max_people_seen,
            "overall_compliance_score": overall_compliance,
            "total_violations_recorded": len(timeline_violations),
            "unknown_helmet_status": unknown_samples,
            "required_ppe": sorted(
                set(SUPPORTED_PPE_CODES)
                if required_ppe is None
                else {c for c in required_ppe if c in SUPPORTED_AI_PPE_CODES}
            ) if False else (
                sorted(SUPPORTED_PPE_CODES)
                if required_ppe is None
                else sorted(c for c in required_ppe if c in SUPPORTED_PPE_CODES)
            ),
            "events_timeline": timeline_violations,
            "detections_timeline": detections_timeline,
            "summary": (
                f"Video analysis processed {analyzed_frames} sampled frames over "
                f"{round(duration_seconds, 1)} seconds. At most {max_people_seen} "
                f"people appeared in a frame; {len(timeline_violations)} distinct "
                f"PPE violation event(s) were identified."
            ),
            "recommendations": (
                [
                    "Review flagged timeline events and resolve missing PPE before work continues.",
                    "Check frames with unknown status where head or torso was occluded.",
                ]
                if timeline_violations or unknown_samples
                else ["No missing required PPE was detected across the sampled video frames."]
            ),
        }


ai_engine = SafetyDetectionEngine()
