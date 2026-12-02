/**
 * Zone Management, PPE Configuration & Camera-to-Zone Mapping.
 */

import { useCallback, useEffect, useState } from "react";
import {
  Camera,
  Check,
  Edit2,
  Info,
  Layers,
  Loader2,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  Video,
} from "lucide-react";
import { api } from "../lib/api";
import { useRealtimeEvents } from "../lib/realtime";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import InputField from "../components/InputField";
import EmptyState from "../components/EmptyState";
import { StatusBadge } from "../components/Badge";

export default function Zones() {
  const [zones, setZones] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingPpeKey, setSavingPpeKey] = useState(null);

  // Create / Edit Zone modal
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState(null);
  const [form, setForm] = useState({
    name: "",
    site: "",
    helmetRequired: true,
    vestRequired: true,
    cameraIds: [],
  });
  const [busy, setBusy] = useState(false);

  // Assign Cameras modal
  const [camModalZone, setCamModalZone] = useState(null);
  const [selectedCamIds, setSelectedCamIds] = useState([]);
  const [camBusy, setCamBusy] = useState(false);

  const fetchData = useCallback(() => {
    Promise.all([api("/zones"), api("/cameras")])
      .then(([zList, cList]) => {
        setZones(zList || []);
        setCameras(cList || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useRealtimeEvents(["zone.updated", "camera.status"], fetchData);

  const openAddModal = () => {
    setEditingZone(null);
    setForm({
      name: "",
      site: "",
      helmetRequired: true,
      vestRequired: true,
      cameraIds: [],
    });
    setZoneModalOpen(true);
  };

  const openEditModal = (zone) => {
    const helmetReq = zone.ppe_requirements.find((r) => r.code === "helmet")?.required ?? false;
    const vestReq = zone.ppe_requirements.find((r) => r.code === "vest")?.required ?? false;
    setEditingZone(zone);
    setForm({
      name: zone.name,
      site: zone.site || "",
      helmetRequired: helmetReq,
      vestRequired: vestReq,
      cameraIds: zone.cameras.map((c) => c.id),
    });
    setZoneModalOpen(true);
  };

  const handleSaveZone = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        site: form.site.trim() || null,
        ppe_requirements: [
          { code: "helmet", required: form.helmetRequired, severity: "critical" },
          { code: "vest", required: form.vestRequired, severity: "high" },
        ],
        camera_ids: form.cameraIds,
      };
      if (editingZone) {
        await api(`/zones/${editingZone.id}`, { method: "PUT", body: payload });
      } else {
        await api("/zones", { method: "POST", body: payload });
      }
      setZoneModalOpen(false);
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to save zone.");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePPE = async (zone, ppeItem) => {
    if (!ppeItem.ai_supported) return;
    const key = `${zone.id}-${ppeItem.code}`;
    setSavingPpeKey(key);
    try {
      await api(`/zones/${zone.id}/ppe`, {
        method: "PUT",
        body: {
          requirements: [
            {
              code: ppeItem.code,
              required: !ppeItem.required,
              severity: ppeItem.severity || (ppeItem.code === "helmet" ? "critical" : "high"),
            },
          ],
        },
      });
      fetchData();
    } catch (err) {
      alert(err.message || "Could not update PPE rule.");
    } finally {
      setSavingPpeKey(null);
    }
  };

  const openAssignCamerasModal = (zone) => {
    setCamModalZone(zone);
    setSelectedCamIds(zone.cameras.map((c) => c.id));
  };

  const toggleCamSelection = (camId) => {
    setSelectedCamIds((prev) =>
      prev.includes(camId) ? prev.filter((id) => id !== camId) : [...prev, camId]
    );
  };

  const handleSaveZoneCameras = async (e) => {
    e.preventDefault();
    if (!camModalZone) return;
    setCamBusy(true);
    try {
      await api(`/zones/${camModalZone.id}/cameras`, {
        method: "PUT",
        body: { camera_ids: selectedCamIds },
      });
      setCamModalZone(null);
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to assign cameras.");
    } finally {
      setCamBusy(false);
    }
  };

  const handleDeleteZone = async (zone) => {
    if (!confirm(`Delete zone "${zone.name}"? Assigned cameras will become unassigned.`)) return;
    try {
      await api(`/zones/${zone.id}`, { method: "DELETE" });
      fetchData();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monitoring Zones & PPE Rules"
        description="Configure workplace zones (e.g., Entry Gate, Production Area, Office Area), assign cameras, and set independent PPE requirements."
        actionText="Create Zone"
        actionIcon={Plus}
        onAction={openAddModal}
      />

      {/* Model capability transparency notice */}
      <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-elevated p-3.5 text-xs text-muted">
        <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-ink">AI Detection Capabilities: </span>
          Live detection actively monitors <strong className="text-ink">Person</strong>,{" "}
          <strong className="text-ink">Safety Helmet</strong>, and{" "}
          <strong className="text-ink">Safety Vest</strong>. PPE items without a loaded detection model (such as gloves or masks) are marked unavailable so no false alerts are generated.
        </div>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
        </div>
      ) : zones.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No monitoring zones configured"
          message="Create zones like Entry Gate, Production Area, or Office Area and toggle PPE requirements per zone."
          actionText="Create First Zone"
          onAction={openAddModal}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {zones.map((zone) => {
            const supportedPpe = zone.ppe_requirements.filter((r) => r.ai_supported);
            const unsupportedPpe = zone.ppe_requirements.filter((r) => !r.ai_supported);

            return (
              <div
                key={zone.id}
                className="rounded-xl border border-line bg-surface p-5 shadow-sm flex flex-col justify-between space-y-4"
              >
                <div className="space-y-4">
                  {/* Zone Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-ink">{zone.name}</h3>
                        {zone.site && (
                          <span className="rounded bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                            {zone.site}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted mt-0.5">
                        {zone.cameras.length} camera(s) assigned · {zone.active_alerts} active alert(s) · {zone.total_violations} total violation(s)
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEditModal(zone)}
                        className="rounded p-1.5 text-muted hover:bg-line/50 hover:text-ink"
                        title="Edit Zone"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteZone(zone)}
                        className="rounded p-1.5 text-muted hover:bg-bad/10 hover:text-bad"
                        title="Delete Zone"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* PPE Requirements Toggles */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted flex items-center gap-1.5">
                      <Shield className="h-3.5 w-3.5 text-accent" />
                      PPE Requirements (Immediate Live Effect)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {supportedPpe.map((item) => {
                        const isBusy = savingPpeKey === `${zone.id}-${item.code}`;
                        return (
                          <button
                            key={item.code}
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleTogglePPE(zone, item)}
                            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition-all ${
                              item.required
                                ? "border-ok/40 bg-ok/10 text-ink"
                                : "border-line bg-surface-elevated text-muted hover:border-accent/40"
                            }`}
                          >
                            <span>{item.name}</span>
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                item.required ? "bg-ok text-white" : "bg-line text-muted"
                              }`}
                            >
                              {isBusy ? "..." : item.required ? "Required" : "Not Required"}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {unsupportedPpe.length > 0 && (
                      <p className="text-[11px] text-muted pt-1">
                        Unsupported by current AI model:{" "}
                        {unsupportedPpe.map((u) => u.name).join(", ")} (not enforced).
                      </p>
                    )}
                  </div>

                  {/* Assigned Cameras */}
                  <div className="space-y-2 border-t border-line/60 pt-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted flex items-center gap-1.5">
                        <Camera className="h-3.5 w-3.5 text-accent" />
                        Assigned Cameras ({zone.cameras.length})
                      </p>
                      <button
                        type="button"
                        onClick={() => openAssignCamerasModal(zone)}
                        className="text-xs font-medium text-accent hover:underline"
                      >
                        Assign Cameras
                      </button>
                    </div>

                    {zone.cameras.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {zone.cameras.map((cam) => (
                          <div
                            key={cam.id}
                            className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface-elevated px-2.5 py-1.5 text-xs"
                          >
                            <Video className="h-3.5 w-3.5 text-accent" />
                            <span className="font-medium text-ink">{cam.name}</span>
                            <StatusBadge status={cam.status} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted italic">
                        No cameras assigned to this zone yet.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Create / Edit Zone Modal ── */}
      <Modal
        isOpen={zoneModalOpen}
        onClose={() => setZoneModalOpen(false)}
        title={editingZone ? `Edit Zone: ${editingZone.name}` : "Create Monitoring Zone"}
      >
        <form onSubmit={handleSaveZone} className="space-y-4">
          <InputField
            id="zone_name"
            label="Zone Name"
            placeholder="e.g. Entry Gate, Production Area, Office Area"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />

          <InputField
            id="zone_site"
            label="Facility / Site (Optional)"
            placeholder="e.g. Main Plant"
            value={form.site}
            onChange={(e) => setForm({ ...form, site: e.target.value })}
          />

          <div className="space-y-2 rounded-lg border border-line bg-surface-elevated p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Required PPE in this Zone
            </p>
            <label className="flex items-center justify-between py-1 text-sm cursor-pointer">
              <span>Safety Helmet</span>
              <input
                type="checkbox"
                checked={form.helmetRequired}
                onChange={(e) => setForm({ ...form, helmetRequired: e.target.checked })}
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent"
              />
            </label>
            <label className="flex items-center justify-between py-1 text-sm cursor-pointer">
              <span>Safety Vest</span>
              <input
                type="checkbox"
                checked={form.vestRequired}
                onChange={(e) => setForm({ ...form, vestRequired: e.target.checked })}
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent"
              />
            </label>
          </div>

          {cameras.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Assigned Cameras
              </p>
              <div className="max-h-40 overflow-y-auto space-y-1.5 rounded-lg border border-line p-2">
                {cameras.map((cam) => {
                  const checked = form.cameraIds.includes(cam.id);
                  const otherZone =
                    cam.location_name && (!editingZone || cam.location_id !== editingZone.id)
                      ? cam.location_name
                      : null;
                  return (
                    <label
                      key={cam.id}
                      className="flex items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-surface-elevated cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setForm((prev) => ({
                              ...prev,
                              cameraIds: checked
                                ? prev.cameraIds.filter((id) => id !== cam.id)
                                : [...prev.cameraIds, cam.id],
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-line text-accent"
                        />
                        <span className="font-medium text-ink">{cam.name}</span>
                      </div>
                      {otherZone && (
                        <span className="text-[11px] text-warn">
                          Currently in: {otherZone} (will move)
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className="btn-outline text-sm"
              onClick={() => setZoneModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-sm" disabled={busy}>
              {busy ? "Saving..." : editingZone ? "Save Zone" : "Create Zone"}
            </button>
          </div>
        </form>
      </Modal>

      {/* ── Assign Cameras Modal ── */}
      <Modal
        isOpen={!!camModalZone}
        onClose={() => setCamModalZone(null)}
        title={`Assign Cameras to ${camModalZone?.name || "Zone"}`}
      >
        <form onSubmit={handleSaveZoneCameras} className="space-y-4">
          <p className="text-xs text-muted">
            Each camera belongs to at most one monitoring zone to avoid conflicting PPE rules. Selecting a camera currently in another zone moves it cleanly here.
          </p>

          {cameras.length === 0 ? (
            <p className="text-xs text-muted italic py-4 text-center">
              No cameras registered yet. Add cameras in the Cameras page first.
            </p>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-1.5 rounded-lg border border-line p-2">
              {cameras.map((cam) => {
                const checked = selectedCamIds.includes(cam.id);
                const otherZone =
                  cam.location_name && cam.location_id !== camModalZone?.id
                    ? cam.location_name
                    : null;
                return (
                  <label
                    key={cam.id}
                    className="flex items-center justify-between rounded px-2.5 py-2 text-xs hover:bg-surface-elevated cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCamSelection(cam.id)}
                        className="h-4 w-4 rounded border-line text-accent"
                      />
                      <div>
                        <p className="font-semibold text-ink">{cam.name}</p>
                        <p className="text-[11px] text-muted uppercase">{cam.kind}</p>
                      </div>
                    </div>
                    {otherZone ? (
                      <span className="text-[11px] text-warn">In: {otherZone}</span>
                    ) : cam.location_id === camModalZone?.id ? (
                      <span className="text-[11px] text-ok font-medium">Assigned here</span>
                    ) : (
                      <span className="text-[11px] text-muted">Unassigned</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className="btn-outline text-sm"
              onClick={() => setCamModalZone(null)}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-sm" disabled={camBusy}>
              {camBusy ? "Saving..." : "Save Assignments"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
