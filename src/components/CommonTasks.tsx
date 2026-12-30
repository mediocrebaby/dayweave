import { useEffect, useRef, useState } from "react";
import type { Tag, Task, TaskInput } from "../types/dayweave";
import { TAG_COLOR_CSS } from "../types/dayweave";
import { fmtDuration } from "../utils/dateUtils";
import { buildHierarchicalTagSelectOptions, getTagFullPath } from "../utils/tags";
import { FluentSelect } from "./FluentSelect";
import { tip } from "./TooltipHost";

// Stored in the workspace's SQLite key/value store, never in the task pool.
export const COMMON_TASKS_KEY = "tasks.common.v1";
export type CommonTask = Pick<Task, "id" | "title" | "duration" | "tagId"> & { steps: string[] };
export type WeaveSource = Task | CommonTask;

export function readCommonTasks(raw: string): CommonTask[] | null {
  try {
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list.every(t => t && typeof t.id === "string" && typeof t.title === "string" &&
      typeof t.tagId === "string" && Number.isInteger(t.duration) && t.duration >= 15 && t.duration <= 1440 &&
      Array.isArray(t.steps) && t.steps.every((s: unknown) => typeof s === "string"))) return list;
  } catch { /* Keep malformed data intact rather than overwriting it on the next save. */ }
  return null;
}

export function commonTaskInput(source: CommonTask, date: string, startMin: number | null): TaskInput {
  return {
    title: source.title, duration: source.duration, tagId: source.tagId, note: "", priority: "", done: false,
    mode: startMin === null ? "flex" : "timeline", date, dateStart: date, dateEnd: date, startMin: startMin ?? 0,
    subtasks: source.steps.map(text => ({ text, done: false })),
  };
}

type PanelProps = {
  items: CommonTask[] | null;
  tags: Tag[];
  onEdit: (item?: CommonTask) => void;
  onWeave: (item: CommonTask) => void;
  onDragStart: (item: CommonTask, x: number, y: number) => void;
  draggingId: string | null;
  suppressClick: () => boolean;
};

export function CommonTaskList({ items, tags, onEdit, onWeave, onDragStart, draggingId, suppressClick }: PanelProps) {
  const groups = new Map<string, CommonTask[]>();
  for (const item of items ?? []) {
    const group = groups.get(item.tagId) ?? [];
    group.push(item);
    groups.set(item.tagId, group);
  }
  return <div className="dw-pool-list win-scroll" role="tabpanel" aria-label="常用任务">
    <button type="button" className="dw-btn-ghost" disabled={!items} onClick={() => onEdit()}>＋ 新建常用任务</button>
    {!items ? <div role="alert">常用任务数据无法读取，未覆盖原数据。</div> : !items.length &&
      <div className="dw-pool-empty">拖到时间轴或日期即可安排，可反复使用。</div>}
    {[...tags, null].map(tag => {
      const group = groups.get(tag?.id ?? "");
      if (!group) return null;
      return <section className="dw-common-group" key={tag?.id ?? ""}>
        <h4>{tag && <span style={{ color: TAG_COLOR_CSS[tag.color] }}>● </span>}{tag ? getTagFullPath(tags, tag) : "未分类"}</h4>
        {group.map(item => <div key={item.id}
          className={`dw-pool-card${draggingId === item.id ? " is-dragging" : ""}`}
          onMouseDown={e => {
            if (e.button !== 0 || (e.target as HTMLElement).closest(".dw-weave-btn")) return;
            onDragStart(item, e.clientX, e.clientY);
          }}>
          <div className="dw-pool-card-top">
            <button type="button" className="dw-pool-card-title" onClick={e => { if (e.detail === 0 || !suppressClick()) onEdit(item); }}
              {...tip("点击编辑，拖到时间轴或日期安排", { side: "top" })}>{item.title}</button>
            <span className="tabular-nums">{fmtDuration(item.duration)}</span>
            <button type="button" className="dw-weave-btn" onClick={() => onWeave(item)}
              {...tip("排入所选日期的空闲时段", { side: "left" })}>排入</button>
          </div>
        </div>)}
      </section>;
    })}
  </div>;
}

const durationOptions = [
  { value: 15, label: "15 分钟" },
  { value: 30, label: "30 分钟" },
  { value: 45, label: "45 分钟" },
  { value: 60, label: "1 小时" },
  { value: 90, label: "1.5 小时" },
  { value: 120, label: "2 小时" },
  { value: 0, label: "自定义（分钟）" },
];

export function CommonTaskEditor({ initial, tags, onClose, onSave }: {
  initial: CommonTask;
  tags: Tag[];
  onClose: () => void;
  onSave: (item: CommonTask, remove: boolean) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [tagId, setTagId] = useState(initial.tagId);
  const [duration, setDuration] = useState(durationOptions.some(o => o.value === initial.duration) ? initial.duration : 0);
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    titleRef.current?.focus();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className="dw-modal" data-modal-popup-root aria-labelledby="common-task-heading"
    onCancel={e => { e.preventDefault(); if (!pending) onClose(); }}>
    <div className="dw-modal-header">
      <div className="dw-common-heading">
        <span className="dw-modal-title" id="common-task-heading">
          {removing ? "删除常用任务？" : initial.id ? "编辑常用任务" : "新建常用任务"}
        </span>
        {!removing && <span>保存后可反复安排</span>}
      </div>
      <button type="button" className="dw-drawer-close" disabled={pending} onClick={onClose} aria-label="关闭弹窗">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    <form className="dw-modal-form win-scroll" onSubmit={async e => {
      e.preventDefault();
      if (pending) return;
      const data = new FormData(e.currentTarget);
      const title = String(data.get("title")).trim();
      if (!removing && !title) { setError("请输入任务名称"); return; }
      setPending(true);
      try {
        await onSave(removing ? initial : {
          id: initial.id || crypto.randomUUID(), title, duration: duration || Number(data.get("duration")),
          tagId, steps: String(data.get("steps")).split("\n").map(s => s.trim()).filter(Boolean),
        }, removing);
        onClose();
      } catch (err) {
        setError(`未能保存更改：${String(err)}`);
        setPending(false);
      }
    }}>
      <fieldset className="dw-common-fields" disabled={pending || removing} hidden={removing}>
        <input ref={titleRef} className="dw-input" name="title" required defaultValue={initial.title}
          aria-label="任务名称" placeholder="准备做什么？（标题）" />
        <label className="dw-common-steps">
          <span>默认子任务<small>每行一项</small></span>
          <textarea name="steps" rows={5} placeholder="输入子任务，按回车换行…" defaultValue={initial.steps.join("\n")} />
        </label>
        <div className="dw-grid-2">
          <div>
            <span className="dw-field-label">任务标签</span>
            <FluentSelect ariaLabel="任务标签" value={tagId} onChange={setTagId}
              options={buildHierarchicalTagSelectOptions(tags, {
                includeUntagged: true, untaggedLabel: "无标签（默认）", untaggedFirst: true,
              })} />
          </div>
          <div>
            <span className="dw-field-label">预计耗时</span>
            <FluentSelect<number> ariaLabel="预计耗时" value={duration} onChange={setDuration} options={durationOptions} />
            {duration === 0 && <input aria-label="自定义时长（分钟）" className="dw-input" type="number" name="duration"
              required min={15} max={1440} defaultValue={initial.duration} />}
          </div>
        </div>
      </fieldset>
      {removing && <p>删除「{initial.title}」不会影响已创建的任务。</p>}
      {error && <div role="alert">{error}</div>}
      <div className="dw-modal-footer">
        {initial.id && !removing && <button type="button" disabled={pending} className="dw-btn-text-danger" style={{marginRight:"auto"}} onClick={() => { setError(""); setRemoving(true); }}>删除</button>}
        <button type="button" disabled={pending} className="dw-btn-text-muted dw-btn-md" style={{ marginLeft: "auto" }} onClick={() => removing ? setRemoving(false) : onClose()}>取消</button>
        <button type="submit" disabled={pending} className={removing ? "dw-btn-danger-outline" : "dw-btn-primary"}>{removing ? "确认删除" : "保存"}</button>
      </div>
    </form>
  </dialog>;
}
