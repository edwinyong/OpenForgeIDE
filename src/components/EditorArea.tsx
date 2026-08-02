import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Editor, { useMonaco } from "@monaco-editor/react";
import type { OnMount } from "@monaco-editor/react";
import { Bot, Check, ChevronLeft, ChevronRight, Circle, FileCode2, MoreHorizontal, Play, Save, SplitSquareHorizontal, SplitSquareVertical, Undo2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { canonicalEditorPath, useAppStore } from "../store";
import type { AiFileReview, EditorGroupId, EditorLayoutNode, EditorSplitOrientation, OpenFile } from "../types";

type MonacoEditor = Parameters<OnMount>[0];
type MonacoApi = Parameters<OnMount>[1];
type EditorViewState = ReturnType<MonacoEditor["saveViewState"]>;

const editorViewStates = new Map<string, EditorViewState>();
const editorInstances = new Map<EditorGroupId, MonacoEditor>();
const pendingModelDisposals = new Set<string>();

function prepareEditorModel(monaco: MonacoApi, path: string, content: string) {
  const model = monaco.editor.getModel(monaco.Uri.parse(path));
  if (pendingModelDisposals.has(path)) {
    model?.dispose();
    pendingModelDisposals.delete(path);
    return;
  }
  if (model && model.getValue() !== content) model.setValue(content);
}

function focusActiveEditorGroup() {
  window.requestAnimationFrame(() => {
    const groupId = useAppStore.getState().activeGroupId;
    const editor = editorInstances.get(groupId);
    if (editor && !editor.getModel()?.isDisposed()) {
      editor.focus();
      return;
    }
    document.querySelector<HTMLElement>(`[data-group-id="${groupId}"] [role="tab"][aria-selected="true"], [data-group-id="${groupId}"] [role="tablist"]`)?.focus();
  });
}

export function EditorArea() {
  const editorLayout = useAppStore((state) => state.editorLayout);
  return <section className="editor-region"><EditorModelLifecycle /><EditorViewStateLifecycle /><EditorLayoutView node={editorLayout} /></section>;
}

function EditorViewStateLifecycle() {
  const groupIds = useAppStore(useShallow((state) => Object.keys(state.editorGroups)));
  useEffect(() => {
    const liveGroups = new Set(groupIds);
    editorViewStates.forEach((_viewState, key) => {
      const delimiter = key.indexOf("\u0000");
      if (delimiter >= 0 && !liveGroups.has(key.slice(0, delimiter))) editorViewStates.delete(key);
    });
  }, [groupIds]);
  return null;
}

function EditorModelLifecycle() {
  const monaco = useMonaco();
  const openPaths = useAppStore(useShallow((state) => state.openFiles.map((file) => file.path)));
  const previousPaths = useRef(new Set<string>());
  const disposalFrame = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!monaco) return;
    const nextPaths = new Set(openPaths);
    previousPaths.current.forEach((path) => { if (!nextPaths.has(path)) pendingModelDisposals.add(path); });
    previousPaths.current = nextPaths;
    if (!pendingModelDisposals.size || disposalFrame.current !== null) return;
    disposalFrame.current = window.requestAnimationFrame(() => {
      disposalFrame.current = null;
      const livePaths = new Set(useAppStore.getState().openFiles.map((file) => file.path));
      pendingModelDisposals.forEach((path) => {
        if (!livePaths.has(path)) {
          monaco.editor.getModel(monaco.Uri.parse(path))?.dispose();
          pendingModelDisposals.delete(path);
        }
      });
    });
  }, [monaco, openPaths]);

  useEffect(() => () => {
    if (disposalFrame.current !== null) window.cancelAnimationFrame(disposalFrame.current);
  }, []);

  return null;
}

const EditorLayoutView = memo(function EditorLayoutView({ node }: { node: EditorLayoutNode }) {
  if (node.kind === "group") return <EditorGroupView groupId={node.groupId} />;
  return <EditorSplitView key={node.id} node={node} />;
});

type SplitLayoutNode = Extract<EditorLayoutNode, { kind: "split" }>;
type SplitDragState = { pointerId: number; index: number; startPosition: number; usablePixels: number; startSizes: number[]; target: HTMLDivElement };
type SplitPairConstraints = { pairSize: number; minimumFirst: number; maximumFirst: number };

const EDITOR_GROUP_MINIMUM = { horizontal: 180, vertical: 120 } as const;
const EDITOR_SASH_EXTENT = 1;

function renderableSplitSizes(node: SplitLayoutNode): number[] {
  if (node.sizes.length !== node.children.length || node.sizes.some((size) => !Number.isFinite(size) || size <= 0)) return node.children.map(() => 1 / node.children.length);
  const total = node.sizes.reduce((sum, size) => sum + size, 0);
  if (!Number.isFinite(total) || total <= 0) return node.children.map(() => 1 / node.children.length);
  return node.sizes.map((size) => size / total);
}

function minimumEditorExtent(node: EditorLayoutNode, axis: SplitLayoutNode["orientation"]): number {
  if (node.kind === "group") return EDITOR_GROUP_MINIMUM[axis];
  const childExtents = node.children.map((child) => minimumEditorExtent(child, axis));
  return node.orientation === axis
    ? childExtents.reduce((sum, extent) => sum + extent, 0) + Math.max(0, node.children.length - 1) * EDITOR_SASH_EXTENT
    : Math.max(EDITOR_GROUP_MINIMUM[axis], ...childExtents);
}

function splitPairConstraints(node: SplitLayoutNode, sizes: number[], index: number, usablePixels: number): SplitPairConstraints {
  if (!node.children[index] || !node.children[index + 1] || !Number.isFinite(sizes[index]) || !Number.isFinite(sizes[index + 1])) return { pairSize: 1, minimumFirst: 0.1, maximumFirst: 0.9 };
  const pairSize = sizes[index] + sizes[index + 1];
  if (usablePixels <= 0) return { pairSize, minimumFirst: pairSize * 0.1, maximumFirst: pairSize * 0.9 };
  const firstMinimum = minimumEditorExtent(node.children[index], node.orientation) / usablePixels;
  const secondMinimum = minimumEditorExtent(node.children[index + 1], node.orientation) / usablePixels;
  const minimumFirst = Math.min(pairSize, firstMinimum);
  const maximumFirst = Math.max(0, pairSize - secondMinimum);
  if (minimumFirst <= maximumFirst) return { pairSize, minimumFirst, maximumFirst };
  const minimumTotal = firstMinimum + secondMinimum;
  const constrained = minimumTotal > 0 ? pairSize * firstMinimum / minimumTotal : pairSize / 2;
  return { pairSize, minimumFirst: constrained, maximumFirst: constrained };
}

function constrainSplitSizes(node: SplitLayoutNode, sizes: number[], usablePixels: number): number[] {
  if (usablePixels <= 0 || !sizes.length) return sizes;
  const minimums = node.children.map((child) => minimumEditorExtent(child, node.orientation) / usablePixels);
  const minimumTotal = minimums.reduce((sum, minimum) => sum + minimum, 0);
  if (!Number.isFinite(minimumTotal) || minimumTotal <= 0) return sizes;
  if (minimumTotal >= 1) return minimums.map((minimum) => minimum / minimumTotal);
  const extras = sizes.map((size, index) => Math.max(0, size - minimums[index]));
  const extraTotal = extras.reduce((sum, extra) => sum + extra, 0);
  if (extraTotal <= 0) return minimums.map((minimum) => minimum + (1 - minimumTotal) / minimums.length);
  return minimums.map((minimum, index) => minimum + (1 - minimumTotal) * extras[index] / extraTotal);
}

function splitPaneId(splitId: string, index: number): string {
  return `${splitId.replace(/[^a-zA-Z0-9_-]/g, "-")}-pane-${index}`;
}

function EditorSplitView({ node }: { node: SplitLayoutNode }) {
  const resizeEditorSplit = useAppStore((state) => state.resizeEditorSplit);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<SplitDragState | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const pendingSizesRef = useRef<number[] | null>(null);
  const [axisExtent, setAxisExtent] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const sizes = useMemo(() => renderableSplitSizes(node), [node]);
  const renderedUsablePixels = Math.max(0, axisExtent - Math.max(0, node.children.length - 1) * EDITOR_SASH_EXTENT);
  const usablePixels = useCallback(() => {
    const container = containerRef.current;
    const extent = node.orientation === "horizontal" ? container?.clientWidth ?? axisExtent : container?.clientHeight ?? axisExtent;
    return Math.max(0, extent - Math.max(0, node.children.length - 1) * EDITOR_SASH_EXTENT);
  }, [axisExtent, node.children.length, node.orientation]);
  const constrainedSizes = useCallback((index: number, firstSize: number, sourceSizes: number[], pixels: number) => {
    const constraints = splitPairConstraints(node, sourceSizes, index, pixels);
    const next = [...sourceSizes];
    next[index] = Math.max(constraints.minimumFirst, Math.min(constraints.maximumFirst, firstSize));
    next[index + 1] = constraints.pairSize - next[index];
    return next;
  }, [node]);
  const commitPendingResize = useCallback(() => {
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
    resizeFrameRef.current = null;
    const pending = pendingSizesRef.current;
    pendingSizesRef.current = null;
    if (pending) resizeEditorSplit(node.id, pending);
  }, [node.id, resizeEditorSplit]);
  const queueResize = useCallback((next: number[]) => {
    pendingSizesRef.current = next;
    if (resizeFrameRef.current !== null) return;
    resizeFrameRef.current = window.requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      const pending = pendingSizesRef.current;
      pendingSizesRef.current = null;
      if (pending) resizeEditorSplit(node.id, pending);
    });
  }, [node.id, resizeEditorSplit]);
  const resizePair = (index: number, firstSize: number) => {
    const next = constrainedSizes(index, firstSize, sizes, usablePixels());
    resizeEditorSplit(node.id, next);
  };
  const startResize = (event: React.PointerEvent<HTMLDivElement>, index: number) => {
    const container = containerRef.current;
    if (!container || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
    dragRef.current = {
      pointerId: event.pointerId,
      index,
      startPosition: node.orientation === "horizontal" ? event.clientX : event.clientY,
      usablePixels: Math.max(0, (node.orientation === "horizontal" ? container.clientWidth : container.clientHeight) - Math.max(0, node.children.length - 1) * EDITOR_SASH_EXTENT),
      startSizes: [...sizes],
      target: event.currentTarget
    };
  };
  const continueResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.usablePixels <= 0) return;
    if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
      commitPendingResize();
      dragRef.current = null;
      setIsDragging(false);
      if (drag.target.hasPointerCapture(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
      return;
    }
    const position = node.orientation === "horizontal" ? event.clientX : event.clientY;
    const delta = (position - drag.startPosition) / drag.usablePixels;
    queueResize(constrainedSizes(drag.index, drag.startSizes[drag.index] + delta, drag.startSizes, drag.usablePixels));
  };
  const finishResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    commitPendingResize();
    dragRef.current = null;
    setIsDragging(false);
  };
  const cancelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
    resizeFrameRef.current = null;
    pendingSizesRef.current = null;
    resizeEditorSplit(node.id, drag.startSizes);
    dragRef.current = null;
    setIsDragging(false);
  };
  const resizeWithKeyboard = (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
    if (event.key === "Escape" && dragRef.current) {
      const drag = dragRef.current;
      if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
      pendingSizesRef.current = null;
      resizeEditorSplit(node.id, drag.startSizes);
      dragRef.current = null;
      setIsDragging(false);
      if (drag.target.hasPointerCapture(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
      event.preventDefault();
      return;
    }
    if (dragRef.current) return;
    const decrement = node.orientation === "horizontal" ? event.key === "ArrowLeft" : event.key === "ArrowUp";
    const increment = node.orientation === "horizontal" ? event.key === "ArrowRight" : event.key === "ArrowDown";
    const constraints = splitPairConstraints(node, sizes, index, usablePixels());
    const step = event.shiftKey ? 0.1 : event.altKey ? 0.01 : 0.03;
    let next = sizes[index];
    if (event.key === "Home") next = constraints.minimumFirst;
    else if (event.key === "End") next = constraints.maximumFirst;
    else if (decrement) next -= step;
    else if (increment) next += step;
    else return;
    event.preventDefault();
    resizePair(index, next);
  };

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const nextExtent = node.orientation === "horizontal" ? container.clientWidth : container.clientHeight;
      setAxisExtent((current) => Math.abs(current - nextExtent) > 0.5 ? nextExtent : current);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [node.orientation]);

  useLayoutEffect(() => {
    if (renderedUsablePixels <= 0 || isDragging) return;
    const constrained = constrainSplitSizes(node, sizes, renderedUsablePixels);
    if (constrained.some((size, index) => Math.abs(size - sizes[index]) > 0.0005)) resizeEditorSplit(node.id, constrained);
  }, [isDragging, node, renderedUsablePixels, resizeEditorSplit, sizes]);

  useLayoutEffect(() => () => {
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
    resizeFrameRef.current = null;
    pendingSizesRef.current = null;
    dragRef.current = null;
  }, []);

  return <div ref={containerRef} className={`editor-layout-split ${node.orientation}`} data-split-id={node.id}>
    {node.children.map((child, index) => {
      const constraints = index < node.children.length - 1 ? splitPairConstraints(node, sizes, index, renderedUsablePixels) : null;
      const pairPercent = constraints ? Math.round(sizes[index] / constraints.pairSize * 100) : 100;
      return <Fragment key={layoutNodeKey(child)}>
      <div id={splitPaneId(node.id, index)} className="editor-layout-child" style={{ flexGrow: sizes[index] ?? 1 }}><EditorLayoutView node={child} /></div>
      {constraints && <div
        className={`editor-sash ${node.orientation}`}
        role="separator"
        aria-label={`Resize editor groups ${index + 1} and ${index + 2}`}
        aria-controls={`${splitPaneId(node.id, index)} ${splitPaneId(node.id, index + 1)}`}
        aria-orientation={node.orientation === "horizontal" ? "vertical" : "horizontal"}
        aria-valuemin={Math.round(constraints.minimumFirst / constraints.pairSize * 100)}
        aria-valuemax={Math.round(constraints.maximumFirst / constraints.pairSize * 100)}
        aria-valuenow={pairPercent}
        aria-valuetext={`First editor group ${pairPercent} percent`}
        tabIndex={0}
        onPointerDown={(event) => startResize(event, index)}
        onPointerMove={continueResize}
        onPointerUp={finishResize}
        onPointerCancel={cancelResize}
        onLostPointerCapture={() => { commitPendingResize(); dragRef.current = null; setIsDragging(false); }}
        onDoubleClick={() => resizePair(index, constraints.pairSize / 2)}
        onKeyDown={(event) => resizeWithKeyboard(event, index)}
      />}
    </Fragment>;
    })}
  </div>;
}

function layoutNodeKey(node: EditorLayoutNode): string {
  return node.kind === "group" ? node.groupId : node.id;
}

const EditorGroupView = memo(function EditorGroupView({ groupId }: { groupId: EditorGroupId }) {
  const group = useAppStore((state) => state.editorGroups[groupId]);
  const activeGroupId = useAppStore((state) => state.activeGroupId);
  const editor = useAppStore((state) => state.editor);
  const aiOpen = useAppStore((state) => state.aiOpen);
  const aiReviews = useAppStore((state) => state.aiReviews);
  const groupFiles = useAppStore(useShallow((state) => {
    const tabs = state.editorGroups[groupId]?.tabs ?? [];
    return tabs.map((tab) => state.openFiles.find((file) => file.path === tab.resourcePath)).filter((file): file is OpenFile => Boolean(file));
  }));
  const activateEditor = useAppStore((state) => state.activateEditor);
  const requestCloseEditor = useAppStore((state) => state.requestCloseEditor);
  const requestCloseEditors = useAppStore((state) => state.requestCloseEditors);
  const splitEditorGroup = useAppStore((state) => state.splitEditorGroup);
  const requestCloseEditorGroup = useAppStore((state) => state.requestCloseEditorGroup);
  const focusEditorGroup = useAppStore((state) => state.focusEditorGroup);
  const updateFile = useAppStore((state) => state.updateFile);
  const saveFile = useAppStore((state) => state.saveFile);
  const setCommandOpen = useAppStore((state) => state.setCommandOpen);
  const setBottom = useAppStore((state) => state.setBottom);
  const toggleAi = useAppStore((state) => state.toggleAi);
  const activeTab = group?.tabs.find((tab) => tab.id === group.activeTabId);
  const active = activeTab ? groupFiles.find((file) => file.path === activeTab.resourcePath) : undefined;
  const activeReviews = useMemo(() => active ? aiReviews.filter((review) => canonicalEditorPath(review.path) === active.path) : [], [active?.path, aiReviews]);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeAll = () => { if (group) requestCloseEditors(groupId, group.tabs.map((tab) => tab.id)); setMenuOpen(false); };
  const openAgent = () => { if (!aiOpen) toggleAi(); };
  const splitGroup = (orientation: EditorSplitOrientation) => {
    if (!active) return;
    const sourceKey = editorViewStateKey(groupId, active.path);
    const sourceViewState = editorInstances.get(groupId)?.saveViewState() ?? editorViewStates.get(sourceKey);
    if (sourceViewState) editorViewStates.set(sourceKey, sourceViewState);
    splitEditorGroup(groupId, orientation);
    const newGroupId = useAppStore.getState().activeGroupId;
    if (newGroupId !== groupId && sourceViewState) editorViewStates.set(editorViewStateKey(newGroupId, active.path), sourceViewState);
  };
  const activatePath = useCallback((path: string) => { const tab = group?.tabs.find((item) => item.resourcePath === path); if (tab) activateEditor(groupId, tab.id); }, [activateEditor, group?.tabs, groupId]);
  const closePath = useCallback((path: string) => {
    const tab = group?.tabs.find((item) => item.resourcePath === path);
    return tab ? requestCloseEditor(groupId, tab.id) : false;
  }, [group?.tabs, groupId, requestCloseEditor]);
  if (!group) return null;
  const panelId = editorPanelId(groupId);

  return <section className={`editor-group ${activeGroupId === groupId ? "active" : ""}`} data-group-id={groupId} onPointerDown={() => focusEditorGroup(groupId)} onFocusCapture={() => focusEditorGroup(groupId)}>
    <div className="editor-tabs">
      <EditorTabStrip groupId={groupId} panelId={panelId} openFiles={groupFiles} activePath={active?.path ?? null} onActivate={activatePath} onClose={closePath} />
      <div className="editor-actions">
        <button title="Open terminal to run the project" onClick={() => setBottom("terminal")}><Play size={14} /></button>
        <button title="Split editor right" onClick={() => splitGroup("horizontal")} disabled={!active}><SplitSquareHorizontal size={15} /></button>
        <button title="Split editor down" onClick={() => splitGroup("vertical")} disabled={!active}><SplitSquareVertical size={15} /></button>
        <div className="editor-menu-wrap"><button title="Editor actions" onClick={() => setMenuOpen((value) => !value)}><MoreHorizontal size={15} /></button>{menuOpen && <div className="editor-menu">
          <button disabled={!active} onClick={() => { if (active) void saveFile(active.path); setMenuOpen(false); }}><Save size={13} /> Save active file</button>
          <button disabled={!activeTab} onClick={() => { if (activeTab) requestCloseEditor(groupId, activeTab.id); setMenuOpen(false); }}><X size={13} /> Close active editor</button>
          <button disabled={!group.tabs.length} onClick={closeAll}><X size={13} /> Close all editors in group</button>
          <button onClick={() => { if (requestCloseEditorGroup(groupId)) focusActiveEditorGroup(); setMenuOpen(false); }}><X size={13} /> Close editor group</button>
        </div>}</div>
      </div>
    </div>
    {active ? <>
      <div className="breadcrumbs"><span>{active.path.split(/[\\/]/).slice(-3).join("  ›  ")}</span><button className="editor-ai-chip" onClick={openAgent}><Bot size={12} /> Add to AI context</button></div>
      <div id={panelId} className="editor-canvas" role="tabpanel" aria-labelledby={editorTabId(groupId, active.path)}>
        <CodeEditor key={groupId} groupId={groupId} autoFocus={activeGroupId === groupId} file={active} reviews={activeReviews} preferences={editor} onChange={(value) => updateFile(active.path, value)} onSave={() => saveFile(active.path)} onPalette={() => setCommandOpen(true)} />
      </div>
    </> : <div className="welcome-screen">
      <div className="welcome-mark"><Bot size={36} /></div>
      <h1>OpenForge</h1>
      <p>Local-first coding with your model, your API and your source code.</p>
      <div className="welcome-actions"><button onClick={() => setCommandOpen(true)}><span>Quick Open</span><kbd>Ctrl P</kbd></button><button onClick={openAgent}><span>New Agent</span><kbd>Ctrl L</kbd></button><button onClick={() => setCommandOpen(true)}><span>Command Palette</span><kbd>Ctrl Shift P</kbd></button></div>
    </div>}
  </section>;
});

interface EditorTabStripProps { groupId: EditorGroupId; panelId: string; openFiles: OpenFile[]; activePath: string | null; onActivate(path: string): void; onClose(path: string): boolean }

const EditorTabStrip = memo(function EditorTabStrip({ groupId, panelId, openFiles, activePath, onActivate, onClose }: EditorTabStripProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const tabOrderKey = openFiles.map((file) => file.path).join("\u0000");
  const [scrollState, setScrollState] = useState({ overflow: false, canScrollLeft: false, canScrollRight: false });

  const updateScrollState = useCallback(() => {
    const strip = stripRef.current;
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!strip || !viewport || !track) return;
    const maximum = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const next = {
      overflow: track.scrollWidth > strip.clientWidth + 1,
      canScrollLeft: viewport.scrollLeft > 1,
      canScrollRight: viewport.scrollLeft < maximum - 1
    };
    setScrollState((current) => current.overflow === next.overflow && current.canScrollLeft === next.canScrollLeft && current.canScrollRight === next.canScrollRight ? current : next);
  }, []);

  const preferredScrollBehavior = useCallback((): ScrollBehavior => {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  }, []);

  const revealActiveTab = useCallback((behavior: ScrollBehavior = "auto") => {
    const viewport = viewportRef.current;
    const tabButton = activePath ? tabRefs.current.get(activePath) : undefined;
    const tab = tabButton?.parentElement;
    if (!viewport || !tab) return;
    const viewportRect = viewport.getBoundingClientRect();
    const tabRect = tab.getBoundingClientRect();
    let delta = 0;
    if (tabRect.left < viewportRect.left) delta = tabRect.left - viewportRect.left;
    else if (tabRect.right > viewportRect.right) delta = tabRect.right - viewportRect.right;
    if (Math.abs(delta) > 1) viewport.scrollBy({ left: delta, behavior });
  }, [activePath]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onScroll = () => updateScrollState();
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const maximum = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      if (maximum <= 1) return;
      const rawDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
      const before = viewport.scrollLeft;
      const next = Math.max(0, Math.min(maximum, before + rawDelta * unit));
      if (Math.abs(next - before) <= 0.5) return;
      viewport.scrollLeft = next;
      event.preventDefault();
      updateScrollState();
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(() => {
      updateScrollState();
      revealActiveTab("auto");
    });
    if (stripRef.current) observer.observe(stripRef.current);
    observer.observe(viewport);
    if (trackRef.current) observer.observe(trackRef.current);
    updateScrollState();
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
    };
  }, [revealActiveTab, updateScrollState]);

  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      updateScrollState();
      revealActiveTab("auto");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activePath, revealActiveTab, tabOrderKey, updateScrollState]);

  const scrollByPage = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({ left: direction * Math.max(120, viewport.clientWidth * 0.6), behavior: preferredScrollBehavior() });
  };
  const activateAt = (index: number) => {
    const file = openFiles[index];
    if (!file) return;
    onActivate(file.path);
    window.requestAnimationFrame(() => tabRefs.current.get(file.path)?.focus());
  };
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let target = index;
    if (event.key === "ArrowLeft") target = Math.max(0, index - 1);
    else if (event.key === "ArrowRight") target = Math.min(openFiles.length - 1, index + 1);
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = openFiles.length - 1;
    else return;
    event.preventDefault();
    activateAt(target);
  };
  const closeTab = (path: string) => {
    const index = openFiles.findIndex((file) => file.path === path);
    const remaining = openFiles.filter((file) => file.path !== path);
    const focusPath = activePath === path ? remaining[Math.max(0, index - 1)]?.path : activePath;
    if (!onClose(path)) {
      window.requestAnimationFrame(() => tabRefs.current.get(path)?.focus());
      return;
    }
    window.requestAnimationFrame(() => {
      if (focusPath) tabRefs.current.get(focusPath)?.focus();
      else viewportRef.current?.focus();
    });
  };

  return <div className="editor-tab-strip" ref={stripRef}>
    <div className="tabs-scroll" ref={viewportRef} role="tablist" aria-label="Open editors" tabIndex={-1}>
      <div className="tabs-track" ref={trackRef}>
      {openFiles.map((file, index) => {
        const dirty = file.content !== file.savedContent;
        const active = activePath === file.path;
        return <div key={file.path} className={`editor-tab ${active ? "active" : ""} ${dirty ? "dirty" : ""}`}>
          <button
            id={editorTabId(groupId, file.path)}
            className="editor-tab-main"
            ref={(element) => { if (element) tabRefs.current.set(file.path, element); else tabRefs.current.delete(file.path); }}
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            aria-label={`${file.name}${dirty ? ", unsaved changes" : ""}`}
            title={file.path}
            tabIndex={active ? 0 : -1}
            onClick={() => onActivate(file.path)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeTab(file.path); } }}
          >
            <FileCode2 size={14} aria-hidden="true" /><span>{file.name}</span>
          </button>
          <span className="tab-end">
            {dirty && <Circle className="dirty-dot" size={8} fill="currentColor" aria-hidden="true" />}
            <button className="tab-close-button" type="button" tabIndex={active ? 0 : -1} aria-label={`Close ${file.name}${dirty ? ", unsaved changes" : ""}`} title={`Close ${file.name}`} onClick={() => closeTab(file.path)}><X size={13} aria-hidden="true" /></button>
          </span>
        </div>;
      })}
      </div>
    </div>
    {scrollState.overflow && <div className="tab-scroll-controls" role="group" aria-label="Scroll editor tabs">
      <button className="tab-scroll-button" type="button" title="Scroll tabs left" aria-label="Scroll tabs left" disabled={!scrollState.canScrollLeft} onClick={() => scrollByPage(-1)}><ChevronLeft size={14} /></button>
      <button className="tab-scroll-button" type="button" title="Scroll tabs right" aria-label="Scroll tabs right" disabled={!scrollState.canScrollRight} onClick={() => scrollByPage(1)}><ChevronRight size={14} /></button>
    </div>}
  </div>;
}, sameTabStripProps);

function sameTabStripProps(previous: EditorTabStripProps, next: EditorTabStripProps): boolean {
  if (previous.groupId !== next.groupId || previous.panelId !== next.panelId || previous.activePath !== next.activePath || previous.openFiles.length !== next.openFiles.length || previous.onActivate !== next.onActivate || previous.onClose !== next.onClose) return false;
  return previous.openFiles.every((file, index) => {
    const candidate = next.openFiles[index];
    return file.path === candidate.path && file.name === candidate.name && (file.content !== file.savedContent) === (candidate.content !== candidate.savedContent);
  });
}

function editorTabId(groupId: EditorGroupId, path: string): string {
  const value = `${groupId}:${path}`;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return `editor-tab-${(hash >>> 0).toString(36)}`;
}

function editorPanelId(groupId: EditorGroupId): string {
  return `editor-panel-${groupId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function editorViewStateKey(groupId: EditorGroupId, path: string): string {
  return `${groupId}\u0000${path}`;
}

function CodeEditor({ groupId, autoFocus, file, reviews, preferences, onChange, onSave, onPalette }: { groupId: EditorGroupId; autoFocus: boolean; file: OpenFile; reviews: AiFileReview[]; preferences: import("../store").EditorPreferences; onChange(value: string): void; onSave(): void; onPalette(): void }) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const decorationIds = useRef<string[]>([]);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onPaletteRef = useRef(onPalette);
  const preferencesRef = useRef(preferences);
  const autoFocusRef = useRef(autoFocus);
  const fileContentRef = useRef(file.content);
  const viewStateKey = editorViewStateKey(groupId, file.path);
  const currentViewStateKey = useRef(viewStateKey);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onPaletteRef.current = onPalette;
  preferencesRef.current = preferences;
  autoFocusRef.current = autoFocus;
  fileContentRef.current = file.content;

  useLayoutEffect(() => {
    const previousKey = currentViewStateKey.current;
    if (previousKey !== viewStateKey && editorRef.current) editorViewStates.set(previousKey, editorRef.current.saveViewState());
    if (previousKey !== viewStateKey && monacoRef.current) prepareEditorModel(monacoRef.current, file.path, fileContentRef.current);
    currentViewStateKey.current = viewStateKey;
  }, [file.path, viewStateKey]);

  useLayoutEffect(() => () => {
    if (editorRef.current) editorViewStates.set(currentViewStateKey.current, editorRef.current.saveViewState());
    if (editorInstances.get(groupId) === editorRef.current) editorInstances.delete(groupId);
  }, [groupId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const editor = editorRef.current;
      if (!editor || currentViewStateKey.current !== viewStateKey) return;
      const viewState = editorViewStates.get(viewStateKey);
      if (viewState) editor.restoreViewState(viewState);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [file.path, viewStateKey]);

  const handleChange = useCallback((value: string | undefined) => onChangeRef.current(value ?? ""), []);
  const editorOptions = useMemo(() => ({
    fontFamily: preferences.fontFamily,
    fontSize: preferences.fontSize,
    lineHeight: Math.round(preferences.fontSize * 1.6),
    tabSize: preferences.tabSize,
    minimap: { enabled: preferences.minimap, scale: 1 },
    smoothScrolling: true,
    cursorSmoothCaretAnimation: "on" as const,
    padding: { top: 12 },
    renderLineHighlight: "all" as const,
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: true, indentation: true },
    automaticLayout: true,
    stickyScroll: { enabled: preferences.stickyScroll },
    wordWrap: "off" as const
  }), [preferences.fontFamily, preferences.fontSize, preferences.minimap, preferences.stickyScroll, preferences.tabSize]);

  useEffect(() => {
    const editor = editorRef.current, monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const decorations = reviews.flatMap((review) => review.hunks.filter((hunk) => hunk.status === "pending").map((hunk) => {
      const startLineNumber = Math.max(1, hunk.afterStart + 1), endLineNumber = Math.max(startLineNumber, hunk.afterEnd);
      const deletion = hunk.afterStart === hunk.afterEnd && hunk.beforeStart !== hunk.beforeEnd;
      return { range: new monaco.Range(startLineNumber, 1, endLineNumber, 1), options: { isWholeLine: true, className: deletion ? "ai-edit-deleted-line" : "ai-edit-added-line", linesDecorationsClassName: deletion ? "ai-edit-deleted-gutter" : "ai-edit-added-gutter", overviewRuler: { color: deletion ? "#f48771" : "#73c991", position: monaco.editor.OverviewRulerLane.Left } } };
    }));
    decorationIds.current = editor.deltaDecorations(decorationIds.current, decorations);
    return () => { if (!editor.getModel()?.isDisposed()) decorationIds.current = editor.deltaDecorations(decorationIds.current, []); };
  }, [reviews]);
  return <div className="editor-pane"><AiReviewBar reviews={reviews} /><div className="editor-monaco"><Editor path={file.path} language={file.language} value={file.content} theme="vs-dark" keepCurrentModel saveViewState={false} beforeMount={(monaco) => prepareEditorModel(monaco, file.path, file.content)} onChange={handleChange} onMount={(editor, monaco) => {
    editorRef.current = editor; monacoRef.current = monaco;
    editorInstances.set(groupId, editor);
    const viewState = editorViewStates.get(currentViewStateKey.current);
    if (viewState) editor.restoreViewState(viewState);
    if (autoFocusRef.current) editor.focus();
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, async () => { if (preferencesRef.current.formatOnSave) await editor.getAction("editor.action.formatDocument")?.run(); onSaveRef.current(); });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => onPaletteRef.current());
  }} options={editorOptions} /></div></div>;
}

function AiReviewBar({ reviews }: { reviews: AiFileReview[] }) {
  const resolveAiHunk = useAppStore((state) => state.resolveAiHunk);
  const pending = useMemo(() => reviews.flatMap((review) => review.hunks.filter((hunk) => hunk.status === "pending").map((hunk) => ({ review, hunk }))), [reviews]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => setIndex((value) => Math.min(value, Math.max(0, pending.length - 1))), [pending.length]);
  if (!pending.length) return null;
  const current = pending[index];
  const resolve = async (action: "keep" | "undo") => { setError(""); try { await resolveAiHunk(current.review.id, current.hunk.id, action); } catch (reason) { setError(String(reason)); } };
  const resolveAll = async (action: "keep" | "undo") => { setError(""); try { for (const item of pending) await resolveAiHunk(item.review.id, item.hunk.id, action); } catch (reason) { setError(String(reason)); } };
  return <div className="ai-review-bar"><div><span className="ai-review-dot" /><strong>AI edit</strong><span>{index + 1} of {pending.length}</span><span>lines {current.hunk.afterStart + 1}–{Math.max(current.hunk.afterStart + 1, current.hunk.afterEnd)}</span></div><div><button title="Previous change" disabled={index === 0} onClick={() => setIndex((value) => value - 1)}><ChevronLeft size={13} /></button><button title="Next change" disabled={index === pending.length - 1} onClick={() => setIndex((value) => value + 1)}><ChevronRight size={13} /></button><button className="review-keep" onClick={() => void resolve("keep")}><Check size={12} /> Keep</button><button className="review-undo" onClick={() => void resolve("undo")}><Undo2 size={12} /> Undo</button><button onClick={() => void resolveAll("keep")}>Keep all</button><button onClick={() => void resolveAll("undo")}>Undo all</button></div>{error && <span className="ai-review-error">{error}</span>}</div>;
}
