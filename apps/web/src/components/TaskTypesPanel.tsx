import { useState } from "react";
import { Plus, Trash2, ClipboardList } from "lucide-react";
import type { TaskField, TaskFieldType } from "@mint/shared";
import { apiRequest } from "../lib/api.ts";
import type { TaskTypeRow } from "../types.ts";

const FIELD_TYPES: TaskFieldType[] = [
  "text",
  "number",
  "date",
  "single_select",
  "multi_select",
  "file_upload",
  "user_picker",
];

interface EditableField {
  key: string;
  label: string;
  type: TaskFieldType;
  required: boolean;
  defaultValue: string;
  optionsText: string;
}

interface TaskTypesPanelProps {
  taskTypes: TaskTypeRow[];
  onChanged: () => Promise<void>;
}

export default function TaskTypesPanel({ taskTypes, onChanged }: TaskTypesPanelProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<EditableField[]>([
    { key: "notes", label: "Review Notes", type: "text", required: true, defaultValue: "", optionsText: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const addField = () => {
    setFields((prev) => [
      ...prev,
      {
        key: `field_${prev.length + 1}`,
        label: "New Field",
        type: "text",
        required: false,
        defaultValue: "",
        optionsText: "",
      },
    ]);
  };

  const updateField = (idx: number, patch: Partial<EditableField>) => {
    setFields((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeField = (idx: number) => {
    setFields((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOkMsg(null);
    setSaving(true);
    try {
      const payloadFields: TaskField[] = fields.map((f) => {
        const needsOptions = f.type === "single_select" || f.type === "multi_select";
        const options = needsOptions
          ? f.optionsText
              .split(",")
              .map((o) => o.trim())
              .filter(Boolean)
          : undefined;
        return {
          key: f.key.trim(),
          label: f.label.trim(),
          type: f.type,
          required: f.required,
          defaultValue: f.defaultValue.trim() ? f.defaultValue.trim() : undefined,
          options,
        };
      });

      await apiRequest("/api/v1/task-types", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          fields: payloadFields,
        }),
      });
      setName("");
      setDescription("");
      setFields([
        { key: "notes", label: "Review Notes", type: "text", required: true, defaultValue: "", optionsText: "" },
      ]);
      setOkMsg("Task type created successfully!");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create task type");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this task type?")) return;
    setError(null);
    try {
      await apiRequest(`/api/v1/task-types/${id}`, { method: "DELETE" });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete task type");
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="ui-card p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="h-8 w-8 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center">
            <ClipboardList className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Create Task Type</h3>
            <p className="text-[11px] text-slate-500">Define reusable form schemas for human-in-the-loop Task nodes.</p>
          </div>
        </div>

        {error && (
          <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
            {error}
          </div>
        )}
        {okMsg && (
          <div className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5">
            {okMsg}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="ui-label">Task Type Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Vendor Security Review"
              className="ui-input"
            />
          </div>
          <div>
            <label className="ui-label">Description (optional)</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Checklist before onboarding a vendor"
              className="ui-input"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between pt-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
              Form Fields ({fields.length})
            </span>
            <button
              type="button"
              onClick={addField}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" /> Add Field
            </button>
          </div>

          {fields.map((f, idx) => (
            <div
              key={idx}
              className="grid grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200/80 rounded-xl p-2.5"
            >
              <input
                required
                value={f.key}
                placeholder="key"
                onChange={(e) => updateField(idx, { key: e.target.value })}
                className="col-span-2 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
              />
              <input
                required
                value={f.label}
                placeholder="Label"
                onChange={(e) => updateField(idx, { label: e.target.value })}
                className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              />
              <select
                value={f.type}
                onChange={(e) => updateField(idx, { type: e.target.value as TaskFieldType })}
                className="col-span-2 px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {FIELD_TYPES.map((ft) => (
                  <option key={ft} value={ft}>{ft}</option>
                ))}
              </select>
              <input
                value={f.type === "single_select" || f.type === "multi_select" ? f.optionsText : f.defaultValue}
                placeholder={
                  f.type === "single_select" || f.type === "multi_select"
                    ? "opt1, opt2, opt3"
                    : "default (optional)"
                }
                onChange={(e) =>
                  updateField(
                    idx,
                    f.type === "single_select" || f.type === "multi_select"
                      ? { optionsText: e.target.value }
                      : { defaultValue: e.target.value }
                  )
                }
                className="col-span-3 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              />
              <label className="col-span-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={f.required}
                  className="accent-emerald-600"
                  onChange={(e) => updateField(idx, { required: e.target.checked })}
                />
                Required
              </label>
              <button
                type="button"
                disabled={fields.length <= 1}
                onClick={() => removeField(idx)}
                className="col-span-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 justify-self-end p-1 rounded-lg hover:bg-rose-50 transition-colors"
                title="Remove field"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <button type="submit" disabled={saving} className="ui-btn-primary">
          {saving ? "Saving…" : "Save Task Type"}
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {taskTypes.map((tt) => (
          <div key={tt.id} className="ui-card-interactive p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">{tt.name}</h4>
                {tt.description && <p className="text-xs text-slate-500 mt-0.5">{tt.description}</p>}
              </div>
              <button
                onClick={() => handleDelete(tt.id)}
                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                title="Delete task type"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-slate-100">
              {tt.fields.map((f) => (
                <div key={f.key} className="flex items-center justify-between text-xs py-0.5">
                  <span className="font-medium text-slate-700">
                    {f.label} {f.required && <span className="text-rose-500">*</span>}
                  </span>
                  <span className="font-mono text-[10px] bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full text-slate-600">
                    {f.type}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
