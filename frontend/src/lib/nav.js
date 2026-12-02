/**
 * Navigation configuration for the SafeGuard AI workplace safety console.
 */

import {
  BellRing,
  Camera,
  FileBarChart,
  FileVideo,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Settings,
  Video,
} from "lucide-react";

export const NAV = [
  {
    group: "Monitoring",
    items: [
      {
        to: "/",
        label: "Dashboard",
        icon: LayoutDashboard,
      },
      {
        to: "/live",
        label: "Live Monitoring",
        icon: Video,
      },
      {
        to: "/alerts",
        label: "Alerts & Incidents",
        icon: BellRing,
      },
    ],
  },
  {
    group: "AI Safety Analysis",
    items: [
      {
        to: "/analysis/image",
        label: "Image Analysis",
        icon: ImageIcon,
      },
      {
        to: "/analysis/video",
        label: "Video Analysis",
        icon: FileVideo,
      },
    ],
  },
  {
    group: "Configuration",
    items: [
      {
        to: "/cameras",
        label: "Cameras",
        icon: Camera,
      },
      {
        to: "/zones",
        label: "Zones & PPE Rules",
        icon: Layers,
      },
    ],
  },
  {
    group: "Administration",
    items: [
      {
        to: "/reports",
        label: "Reports",
        icon: FileBarChart,
      },
      {
        to: "/settings",
        label: "Settings",
        icon: Settings,
      },
    ],
  },
];
