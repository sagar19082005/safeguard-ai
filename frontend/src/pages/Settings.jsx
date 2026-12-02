/**
 * Organization Settings, Team Management & Notification Preferences.
 */

import { useEffect, useState } from "react";
import {
  Bell,
  Building,
  Check,
  History,
  Loader2,
  Lock,
  Plus,
  Shield,
  Sliders,
  UserCheck,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import InputField from "../components/InputField";

export default function Settings() {
  const [activeTab, setActiveTab] = useState("organization");
  const [org, setOrg] = useState({ name: "", evidence_retention_days: 30, alert_cooldown_seconds: 180 });
  const [notifs, setNotifs] = useState({
    browser_enabled: true,
    email_enabled: false,
    sound_enabled: true,
    escalation_minutes: 10,
  });
  const [team, setTeam] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [memberForm, setMemberForm] = useState({
    full_name: "",
    email: "",
    role: "safety_officer",
    password: "",
  });
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchSettings = () => {
    Promise.all([
      api("/settings/organization"),
      api("/settings/notifications"),
      api("/settings/team"),
      api("/settings/audit-logs"),
    ])
      .then(([orgData, notifData, teamData, logs]) => {
        setOrg(orgData);
        setNotifs(notifData);
        setTeam(teamData);
        setAuditLogs(logs);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchSettings();
  }, []);

  const handleSaveOrg = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/settings/organization", {
        method: "PUT",
        body: {
          name: org.name,
          evidence_retention_days: Number(org.evidence_retention_days),
          alert_cooldown_seconds: Number(org.alert_cooldown_seconds),
        },
      });
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNotifs = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/settings/notifications", {
        method: "PUT",
        body: notifs,
      });
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/settings/team", {
        method: "POST",
        body: memberForm,
      });
      setTeamModalOpen(false);
      setMemberForm({ full_name: "", email: "", role: "safety_officer", password: "" });
      fetchSettings();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Administration"
        description="Configure organization details, safety retention policy, notification channels, and user permissions."
      />

      {/* ── Settings Tabs ── */}
      <div className="flex items-center gap-2 border-b border-line pb-3 overflow-x-auto">
        {[
          { id: "organization", label: "Organization Profile", icon: Building },
          { id: "notifications", label: "Alert Notifications", icon: Bell },
          { id: "team", label: "Safety Team Members", icon: Users },
          { id: "audit", label: "Audit Log Trail", icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors shrink-0 ${
                isSelected
                  ? "bg-accent text-surface shadow-sm"
                  : "bg-surface text-muted hover:bg-line/40 hover:text-ink border border-line"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {savedSuccess && (
        <div className="rounded-lg border border-ok/40 bg-ok/10 p-3 text-sm text-ok flex items-center gap-2">
          <Check className="h-4 w-4" />
          Settings updated successfully.
        </div>
      )}

      {/* ── TAB 1: Organization Profile ── */}
      {activeTab === "organization" && (
        <form onSubmit={handleSaveOrg} className="max-w-xl space-y-5 rounded-lg border border-line bg-surface p-6 shadow-sm">
          <h2 className="text-base font-semibold text-ink">Organization Details</h2>

          <InputField
            id="org_name"
            label="Organization / Company Name"
            value={org.name}
            onChange={(e) => setOrg({ ...org, name: e.target.value })}
            required
          />

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Evidence Video &amp; Snapshot Retention (Days)</span>
            <input
              type="number"
              min="1"
              max="365"
              className="field"
              value={org.evidence_retention_days}
              onChange={(e) => setOrg({ ...org, evidence_retention_days: e.target.value })}
              required
            />
            <span className="text-xs text-muted block mt-1">
              Violations and snapshot recordings older than this will be automatically archived.
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Alert Cooldown Window (Seconds)</span>
            <input
              type="number"
              min="10"
              max="3600"
              className="field"
              value={org.alert_cooldown_seconds ?? 180}
              onChange={(e) => setOrg({ ...org, alert_cooldown_seconds: e.target.value })}
              required
            />
            <span className="text-xs text-muted block mt-1">
              Minimum seconds between repeated alerts for the same PPE violation on the same camera (10s - 3600s).
            </span>
          </label>

          <button type="submit" className="btn text-sm" disabled={busy}>
            {busy ? "Saving..." : "Save Organization Profile"}
          </button>
        </form>
      )}

      {/* ── TAB 2: Notifications ── */}
      {activeTab === "notifications" && (
        <form onSubmit={handleSaveNotifs} className="max-w-xl space-y-5 rounded-lg border border-line bg-surface p-6 shadow-sm">
          <h2 className="text-base font-semibold text-ink">Incident Alert Dispatch Settings</h2>

          <div className="space-y-3">
            <label className="flex items-center gap-3 p-3 rounded-lg border border-line hover:bg-bg/40 cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={notifs.browser_enabled}
                onChange={(e) => setNotifs({ ...notifs, browser_enabled: e.target.checked })}
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent"
              />
              <div>
                <p className="font-medium text-sm text-ink">Browser Push Notifications</p>
                <p className="text-xs text-muted">Receive desktop notifications when high or critical violations occur.</p>
              </div>
            </label>

            <label className="flex items-center gap-3 p-3 rounded-lg border border-line hover:bg-bg/40 cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={notifs.sound_enabled}
                onChange={(e) => setNotifs({ ...notifs, sound_enabled: e.target.checked })}
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent"
              />
              <div>
                <p className="font-medium text-sm text-ink">Audible Alarm Tones</p>
                <p className="text-xs text-muted">Play an alert chime in the monitoring console when an alert is triggered.</p>
              </div>
            </label>

            <label className="flex items-center gap-3 p-3 rounded-lg border border-line hover:bg-bg/40 cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={notifs.email_enabled}
                onChange={(e) => setNotifs({ ...notifs, email_enabled: e.target.checked })}
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent"
              />
              <div>
                <p className="font-medium text-sm text-ink">Email Escalation Digests</p>
                <p className="text-xs text-muted">Send automated shift incident summaries to safety officers.</p>
              </div>
            </label>
          </div>

          <label className="block text-sm pt-2">
            <span className="mb-1 block font-medium">Alert Escalation Window (Minutes)</span>
            <select
              className="field"
              value={notifs.escalation_minutes}
              onChange={(e) => setNotifs({ ...notifs, escalation_minutes: Number(e.target.value) })}
            >
              <option value="5">5 Minutes (Immediate high hazard)</option>
              <option value="10">10 Minutes (Standard)</option>
              <option value="20">20 Minutes</option>
              <option value="30">30 Minutes</option>
            </select>
            <span className="text-xs text-muted block mt-1">
              Unacknowledged alerts escalate to team supervisors if not reviewed within this window.
            </span>
          </label>

          <button type="submit" className="btn text-sm" disabled={busy}>
            {busy ? "Saving..." : "Update Preferences"}
          </button>
        </form>
      )}

      {/* ── TAB 3: Safety Team Members ── */}
      {activeTab === "team" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-base font-semibold text-ink">Authorized Team Accounts</h2>
              <p className="text-xs text-muted">Users permitted to review violations and acknowledge alerts.</p>
            </div>
            <button onClick={() => setTeamModalOpen(true)} className="btn text-xs gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Invite Team Member
            </button>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-bg/50 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3">Full Name</th>
                  <th className="px-4 py-3">Work Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {team.map((m) => (
                  <tr key={m.id} className="hover:bg-bg/40 transition-colors">
                    <td className="px-4 py-3 font-semibold text-ink">{m.full_name}</td>
                    <td className="px-4 py-3 text-xs text-muted">{m.email}</td>
                    <td className="px-4 py-3">
                      <span className="capitalize rounded bg-line/60 px-2 py-0.5 text-xs font-medium text-ink">
                        {m.role.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-medium text-ok flex items-center gap-1">
                        <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                        Active
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 4: Audit Logs ── */}
      {activeTab === "audit" && (
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Administrative Audit Trail</h2>
            <p className="text-xs text-muted">Tamper-evident record of account sign-ins and system policy modifications.</p>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-bg/50 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Event Action</th>
                  <th className="px-4 py-3">Event ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-bg/40 transition-colors text-xs">
                    <td className="px-4 py-3 text-muted whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono font-medium text-ink">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-muted font-mono">
                      #{log.id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Add Team Member Modal ── */}
      <Modal isOpen={teamModalOpen} onClose={() => setTeamModalOpen(false)} title="Invite Safety Officer or Viewer">
        <form onSubmit={handleAddMember} className="space-y-4">
          <InputField
            id="full_name"
            label="Officer Full Name"
            placeholder="e.g. David Miller"
            value={memberForm.full_name}
            onChange={(e) => setMemberForm({ ...memberForm, full_name: e.target.value })}
            required
          />

          <InputField
            id="email"
            label="Work Email"
            type="email"
            placeholder="david@company.com"
            value={memberForm.email}
            onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
            required
          />

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Access Role & Permission Tier</span>
            <select
              className="field"
              value={memberForm.role}
              onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value })}
            >
              <option value="safety_officer">Safety Officer (Can manage cameras, zones, and alerts)</option>
              <option value="admin">Administrator (Full access, billing & user management)</option>
              <option value="viewer">Viewer (Read-only access to monitoring dashboards)</option>
            </select>
          </label>

          <InputField
            id="password"
            label="Initial Password"
            type="password"
            minLength={8}
            placeholder="••••••••••••"
            value={memberForm.password}
            onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })}
            required
          />

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className="btn-outline text-sm"
              onClick={() => setTeamModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-sm" disabled={busy}>
              {busy ? "Inviting..." : "Create Account"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
