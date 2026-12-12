import { useQuery } from "@tanstack/react-query";
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps,
} from "@xyflow/react";
import { ArrowDownRight, ArrowUpLeft, MousePointerClick } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { useTheme } from "../lib/theme";
import type { LineageEdge, LineageNode } from "../lib/types";
import { AskAI } from "./AskAI";
import { EmptyState, ErrorState, LoadingBlock, Skeleton, StatusBadge, cx } from "./ui";

const LAYERS = ["raw", "core", "analytics"] as const;
const COL_W = 240;
const ROW_H = 84;

type DatasetData = { node: LineageNode; color: string; state: "none" | "selected" | "up" | "down" | "dim" | "fault" | "impact" | "fixed" };

/** Optional focus: mark the dataset holding a fault and the downstream datasets it could reach. */
export interface LineageFocus { source: string; impacted: string[]; resolved?: boolean }

const FOCUS_LABEL: Record<string, string> = { fault: "fault is here", impact: "could be affected", fixed: "fault fixed" };
type LayerData = { label: string };

function DatasetNode({ data }: NodeProps<Node<DatasetData>>) {
  const { node, color, state } = data;
  return (
    <div className={cx(
      "w-48 rounded-md border bg-surface px-3 py-2 text-left shadow-sm transition",
      state === "selected" ? "border-accent ring-2 ring-accent/30" : state === "up" || state === "down" ? "border-accent/60"
        : state === "fault" ? "border-critical bg-critical/10 ring-2 ring-critical/30" : state === "impact" ? "border-serious bg-serious/10"
        : state === "fixed" ? "border-good bg-good/10 ring-2 ring-good/30" : "border-line",
      state === "dim" && "opacity-30",
    )}>
      <Handle type="target" position={Position.Left} className="!h-1.5 !w-1.5 !border-0 !bg-ink-3" />
      <div className="flex items-center gap-1.5">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="truncate font-mono text-xs font-medium text-ink">{node.object_name}</span>
        <span className="ml-auto text-[9px] uppercase text-ink-3">{node.object_type.replace("MATERIALIZED_VIEW", "mat. view").toLowerCase()}</span>
      </div>
      {(state === "up" || state === "down") && <div className="mt-0.5 text-[10px] font-medium text-accent">{state === "up" ? "upstream" : "downstream"}</div>}
      {FOCUS_LABEL[state] && <div className={cx("mt-0.5 text-[10px] font-semibold", state === "fault" ? "text-critical" : state === "fixed" ? "text-good" : "text-serious")}>{FOCUS_LABEL[state]}</div>}
      <Handle type="source" position={Position.Right} className="!h-1.5 !w-1.5 !border-0 !bg-ink-3" />
    </div>
  );
}

function LayerLabel({ data }: NodeProps<Node<LayerData>>) {
  return <div className="w-48 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3">{data.label}</div>;
}

const nodeTypes = { dataset: DatasetNode, layer: LayerLabel };

function reach(start: number, edges: LineageEdge[], dir: "up" | "down"): Set<number> {
  const out = new Set<number>();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    for (const e of edges) {
      const [from, to] = dir === "down" ? [e.upstream_node_id, e.downstream_node_id] : [e.downstream_node_id, e.upstream_node_id];
      if (from === id && !out.has(to)) { out.add(to); stack.push(to); }
    }
  }
  return out;
}

/**
 * Stored lineage (monitoring.lineage_nodes / lineage_edges) as an interactive graph:
 * layer labels, zoom/pan, click a dataset to highlight upstream and downstream and see its details.
 */
export function LineageGraph({ focus, showPanel = true }: { focus?: LineageFocus; showPanel?: boolean } = {}) {
  const { chart, theme } = useTheme();
  const g = useQuery({ queryKey: ["lineage-graph"], queryFn: api.lineageGraph });
  const [selected, setSelected] = useState<LineageNode | null>(null);
  const layerColor = (s: string) => chart.series[Math.max(0, LAYERS.indexOf(s as (typeof LAYERS)[number]))] ?? chart.neutral;

  const { nodes, edges } = useMemo(() => {
    if (!g.data) return { nodes: [] as Node[], edges: [] as Edge[] };
    const up = selected ? reach(selected.node_id, g.data.edges, "up") : new Set<number>();
    const down = selected ? reach(selected.node_id, g.data.edges, "down") : new Set<number>();
    // Column = longest path from a source, so arrows always point left to right.
    const depth = new Map<number, number>(g.data.nodes.map((n) => [n.node_id, 0]));
    for (let i = 0; i < g.data.nodes.length; i++) {
      for (const e of g.data.edges) {
        const next = (depth.get(e.upstream_node_id) ?? 0) + 1;
        if (next > (depth.get(e.downstream_node_id) ?? 0) && next <= g.data.nodes.length) depth.set(e.downstream_node_id, next);
      }
    }
    const rowByCol: Record<number, number> = {};
    const datasetNodes: Node<DatasetData>[] = g.data.nodes.map((n) => {
      const col = depth.get(n.node_id) ?? 0;
      const row = (rowByCol[col] = (rowByCol[col] ?? -1) + 1);
      const focusState: DatasetData["state"] = !focus ? "none" : n.dataset === focus.source ? (focus.resolved ? "fixed" : "fault")
        : focus.impacted.includes(n.dataset) ? (focus.resolved ? "none" : "impact") : "dim";
      const state: DatasetData["state"] = !selected ? focusState : n.node_id === selected.node_id ? "selected" : up.has(n.node_id) ? "up" : down.has(n.node_id) ? "down" : "dim";
      return { id: String(n.node_id), type: "dataset", position: { x: col * COL_W, y: 34 + row * ROW_H }, data: { node: n, color: layerColor(n.schema_name), state } };
    });
    // One layer label above each column (the schema of its datasets).
    const labels: Node<LayerData>[] = Object.keys(rowByCol).map((c) => {
      const col = Number(c);
      const schemas = [...new Set(datasetNodes.filter((n) => n.position.x === col * COL_W).map((n) => n.data.node.schema_name))];
      return { id: `layer-${col}`, type: "layer", position: { x: col * COL_W, y: 0 }, data: { label: schemas.join(" / ") }, selectable: false, draggable: false };
    });
    const inPath = (id: number, set: Set<number>) => !!selected && (id === selected.node_id || set.has(id));
    const byId = new Map(g.data.nodes.map((n) => [n.node_id, n.dataset]));
    const inFocus = (id: number) => !!focus && !focus.resolved && [focus.source, ...focus.impacted].includes(byId.get(id) ?? "");
    const edges: Edge[] = g.data.edges.map((e) => {
      const on = (inPath(e.upstream_node_id, up) && inPath(e.downstream_node_id, up)) || (inPath(e.upstream_node_id, down) && inPath(e.downstream_node_id, down));
      const hot = !selected && inFocus(e.upstream_node_id) && inFocus(e.downstream_node_id);
      const color = on ? chart.series[0] : hot ? chart.critical : chart.axis;
      const dimmed = (selected && !on) || (!selected && !!focus && !hot);
      return {
        id: String(e.edge_id), source: String(e.upstream_node_id), target: String(e.downstream_node_id), animated: on || hot, ariaLabel: e.relationship_type,
        style: { stroke: color, strokeWidth: on || hot ? 2 : 1.25, opacity: dimmed ? 0.25 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      };
    });
    return { nodes: [...labels, ...datasetNodes] as Node[], edges };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.data, selected, chart, focus?.source, focus?.resolved, focus?.impacted.join(",")]);

  if (g.isError) return <ErrorState error={g.error} onRetry={() => g.refetch()} />;
  if (g.isLoading) return <Skeleton className="h-80" />;
  if (!g.data?.nodes.length) return <EmptyState title="No lineage stored" message="monitoring.lineage_nodes is empty." />;

  return (
    <div className={cx("grid gap-4", showPanel && "lg:grid-cols-[minmax(0,1fr)_300px]")}>
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-4 border-b border-line px-3 py-2 text-[11px] text-ink-2" aria-label="Legend">
          {LAYERS.map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: layerColor(s) }} />{s}</span>)}
          {focus && (focus.resolved
            ? <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-good bg-good/20" />fault fixed</span>
            : <><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-critical bg-critical/20" />fault is here</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-serious bg-serious/20" />could be affected</span></>)}
          <span className="ml-auto text-ink-3">{g.data.nodes.length} datasets · {g.data.edges.length} stored dependencies</span>
        </div>
        <div className="h-80" aria-label="Interactive lineage graph">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.12 }}
            nodesDraggable={false} nodesConnectable={false} edgesFocusable={false} elementsSelectable preventScrolling={false}
            onNodeClick={(_, n) => n.type === "dataset" && setSelected((n.data as DatasetData).node)} onPaneClick={() => setSelected(null)}
            colorMode={theme} proOptions={{ hideAttribution: true }} minZoom={0.4} maxZoom={1.8}>
            <Background color={chart.grid} gap={20} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>
      {showPanel && <DatasetPanel node={selected} />}
    </div>
  );
}

function DatasetPanel({ node }: { node: LineageNode | null }) {
  const q = useQuery({
    queryKey: ["lineage-ds", node?.schema_name, node?.object_name],
    queryFn: () => api.lineageDataset(node!.schema_name, node!.object_name), enabled: !!node,
  });
  if (!node) {
    return (
      <div className="rounded-lg border border-line bg-surface">
        <EmptyState icon={MousePointerClick} title="Click a dataset" message="See where its data comes from, what it could affect, and its monitoring runs." />
      </div>
    );
  }
  const d = q.data;
  return (
    <div className="rounded-lg border border-line bg-surface p-4 text-xs">
      <p className="break-words font-mono text-sm font-medium">{node.dataset}</p>
      {node.description && <p className="mt-0.5 text-ink-3">{node.description}</p>}
      <div className="mt-2"><AskAI variant="secondary" label="Explain impact" title={`Lineage · ${node.dataset}`}
        explain={(question, history) => api.aiExplain({ context_type: "lineage", context_id: node.dataset, question, history })} /></div>
      {q.isError ? <div className="mt-3"><ErrorState error={q.error} /></div> : !d ? <div className="mt-3"><LoadingBlock rows={3} /></div> : (
        <dl className="mt-3 space-y-3">
          <div>
            <dt className="flex items-center gap-1 font-medium text-ink-2"><ArrowUpLeft className="h-3.5 w-3.5" />Upstream (get_upstream_lineage)</dt>
            <dd className="mt-1 font-mono text-ink">{d.upstream.map((u) => `${u.source_dataset} · ${u.dependency_depth}`).join(", ") || "— source dataset"}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 font-medium text-ink-2"><ArrowDownRight className="h-3.5 w-3.5" />Downstream (get_downstream_impact)</dt>
            <dd className="mt-1 font-mono text-ink">{d.downstream.map((u) => `${u.affected_dataset} · ${u.dependency_depth}`).join(", ") || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-ink-2">Monitoring runs</dt>
            <dd className="mt-1">
              {!d.recent_runs.length ? <span className="text-ink-3">No rules check this dataset.</span> : (
                <ul className="space-y-1">
                  {d.recent_runs.slice(0, 4).map((r) => (
                    <li key={r.run_id} className="flex flex-wrap items-center gap-2">
                      <Link to={`/?tab=lineage&run=${r.run_id}`} className="font-mono text-accent hover:underline">#{r.run_id}</Link>
                      <span className="min-w-0 truncate">{r.rule_name}</span><StatusBadge status={r.status} />
                      <span className="ml-auto text-ink-3">{fmtDateTime(r.started_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}
