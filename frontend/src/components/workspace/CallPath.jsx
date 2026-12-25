import { useMemo, useState } from 'react'
import {
  ReactFlow, Controls, Handle, MarkerType, Position,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import dagre from '@dagrejs/dagre'
import {
  CircleCheck, CodeXml, Cog, Database, FileCode, Folder, Globe, SlidersHorizontal, Sparkles, User,
} from 'lucide-react'
import Notice from './Notice'
import { useRequest } from './useRequest'
import { getMap } from '../../lib/api'
import { fileName, lineRange, repoLabel } from '../../lib/repo'

const KINDS = {
  user_action:        { icon: User, name: 'User action' },
  api_endpoint:       { icon: Globe, name: 'API endpoint' },
  controller:         { icon: SlidersHorizontal, name: 'Controller' },
  function:           { icon: CodeXml, name: 'Function' },
  background_process: { icon: Cog, name: 'Background process' },
  ai_service:         { icon: Sparkles, name: 'AI service' },
  database:           { icon: Database, name: 'Storage' },
  output:             { icon: CircleCheck, name: 'Result' },
  file:               { icon: FileCode, name: 'File' },
  folder:             { icon: Folder, name: 'Folder' },
}

// Folder names are short, and a map has many of them side by side.
const widthOf = (flow) => (flow.about === 'parts' ? 236 : 320)

// The layout needs each step's height before it is drawn, so estimate the lines.
const linesOf = (text, perLine) => {
  let lines = 1
  let used = 0
  for (const word of (text || '').split(' ')) {
    if (used && used + word.length > perLine) { lines += 1; used = 0 }
    used += word.length + 1
  }
  return lines
}
const heightOf = (node, width) =>
  46 + 22 * linesOf(node.label, width / 10.5) + (node.detail ? 4 + 20 * linesOf(node.detail.replaceAll('`', ''), (width - 60) / 7.1) : 0)

function Step({ data }) {
  const kind = KINDS[data.kind] || KINDS.function
  const Icon = kind.icon
  const where = data.note || (data.kind === 'file' ? data.file : data.file && [fileName(data.file), lineRange(data.startLine, data.endLine)].filter(Boolean).join(', '))

  // What happens comes first, in words. Where it happens is the small print.
  const body = (
    <>
      <span className="flex items-start gap-2.5">
        <Icon size={18} aria-hidden="true" className="shrink-0 mt-0.5" />
        <span className="font-semibold leading-[22px] break-words min-w-0">{data.label}</span>
      </span>
      {data.detail && (
        <span className="block mt-1 pl-7 text-[0.875rem] leading-5">
          {data.detail.split('`').map((part, i) => (i % 2 ? <code key={i} className="font-mono text-[0.8125rem] font-medium break-words">{part}</code> : part))}
        </span>
      )}
      <span className={`block mt-0.5 pl-7 text-ink-soft truncate ${data.detail ? 'text-[0.8125rem]' : 'text-[0.875rem]'}`}>{where || kind.name}</span>
    </>
  )

  return (
    <div style={{ width: data.width }}>
      <Handle type="target" position={Position.Top} className="!opacity-0" />
      {data.file ? (
        <button
          type="button"
          title={`${kind.name}. Open ${data.file}`}
          onClick={() => data.onOpen(data, { cited: data.cited })}
          style={{ minHeight: data.height }}
          className={`nodrag nopan w-full text-left px-4 py-2 rounded-md border-2 transition-colors duration-150 cursor-pointer ${
            data.active ? 'border-marker-deep bg-marker-soft' : 'border-ink bg-paper hover:bg-bar'
          }`}
        >
          {body}
        </button>
      ) : (
        <div style={{ minHeight: data.height }} className="px-4 py-2 rounded-md border-2 border-dashed border-ink/40 bg-paper">
          {body}
        </div>
      )}
      <Handle type="source" position={Position.Bottom} className="!opacity-0" />
    </div>
  )
}

const nodeTypes = { step: Step }

function layout(flow, onOpen, activeStep) {
  const width = widthOf(flow)
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({ rankdir: 'TB', nodesep: 32, ranksep: 44 })

  const ids = new Set(flow.nodes.map((n) => n.id))
  // Skip edges that point at a step that does not exist.
  const links = (flow.edges || []).filter((e) => ids.has(e.source) && ids.has(e.target))
  flow.nodes.forEach((n) => graph.setNode(n.id, { width, height: heightOf(n, width) }))
  links.forEach((e) => graph.setEdge(e.source, e.target))
  dagre.layout(graph)

  return {
    nodes: flow.nodes.map((n) => {
      const height = heightOf(n, width)
      const { x, y } = graph.node(n.id)
      return {
        id: n.id,
        type: 'step',
        position: { x: x - width / 2, y: y - height / 2 },
        data: {
          ...n,
          kind: n.type,
          height,
          width,
          onOpen,
          active: n.id === activeStep,
          cited: !flow.about, // only an answer's own steps get the marker
        },
      }
    }),
    edges: links.map((e, i) => ({
      id: `${e.source}-${e.target}-${i}`,
      source: e.source,
      target: e.target,
      label: e.label || undefined,
      type: 'smoothstep',
      // Dashed when both ends are code but no call between them was found. Links
      // to people and results have nothing to check, so they are plain lines.
      style: { stroke: '#12241a', strokeWidth: 1.75, strokeDasharray: e.confirmed === false ? '5 5' : undefined },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#12241a', width: 16, height: 16 },
      labelStyle: { fill: '#12241a', fontSize: 14, fontFamily: '"Public Sans", sans-serif' },
      labelBgStyle: { fill: '#e4f2e1' },
      labelBgPadding: [6, 3],
    })),
  }
}

const HINTS = {
  answer: 'Click a step to open its code.',
  functions: 'The AI drew no flow this time, so these are the functions behind the answer and what they use.',
  parts: 'Folders and how they use each other. Click one to open its main file.',
}

const hintFor = (flow) => {
  const guessed = !flow.about && flow.edges.some((e) => e.confirmed === false)
  return HINTS[flow.about || 'answer'] + (guessed ? ' A dashed line is the AI’s reading: no direct call was found in the code.' : '')
}

// The flow the AI drew for an answer, or for the whole repo before a question is
// asked. The folder map is read from the code: the reader can ask for it, and it
// stands in when there is no flow.
export default function CallPath({ repoName, question, flow, waiting, activeStep, onOpen }) {
  const hasFlow = flow?.nodes?.length > 1
  const answerIsMap = flow?.about === 'parts'
  const [wantsMap, setWantsMap] = useState(false)
  const showMap = !waiting && (!hasFlow || answerIsMap || wantsMap)
  const map = useRequest(showMap && !answerIsMap ? repoName : null, (signal) => getMap(repoName, signal))

  const shown = showMap && !answerIsMap ? map.data : flow
  const graph = useMemo(
    () => (shown?.nodes?.length ? layout(shown, onOpen, activeStep) : null),
    [shown, onOpen, activeStep]
  )

  if (waiting || map.loading) {
    return (
      <div className="p-6 sm:p-8 max-w-[26rem]" role="status">
        <p>{waiting ? 'Working out how this repo runs…' : 'Reading the folders…'}</p>
        <span className="pen-wait block h-1.5 mt-3 bg-ink" aria-hidden="true" />
      </div>
    )
  }
  if (map.failed) {
    return (
      <Notice tone="error" title="The map didn’t load" action={<button type="button" className="btn" onClick={map.retry}>Try again</button>}>
        {map.message || 'The server can’t be reached.'}
      </Notice>
    )
  }
  if (!graph) {
    return (
      <Notice title="Nothing to draw here">
        This repo’s files don’t use each other in a way that can be read from the code.
      </Notice>
    )
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 flex items-start justify-between gap-4 px-4 sm:px-5 py-2.5 border-b border-rule">
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{showMap ? `The folders of ${repoLabel(repoName)}` : question}</p>
          <p className="text-ink-soft text-[0.9375rem]">{hintFor(shown)}</p>
        </div>
        {hasFlow && !answerIsMap && (
          <button type="button" onClick={() => setWantsMap(!wantsMap)} className="btn-quiet shrink-0 text-[0.9375rem]">
            {wantsMap ? 'Show the flow' : 'Show folders'}
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0">
        <ReactFlow
          key={`${showMap ? repoName : question}:${shown.nodes.length}`}
          nodes={graph.nodes}
          edges={graph.edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          fitView
          fitViewOptions={{ padding: 0.06, maxZoom: 1.1 }}
          minZoom={0.2}
          maxZoom={1.75}
          proOptions={{ hideAttribution: true }}
          className="!bg-bar"
        >
          <Controls position="top-left" showInteractive={false} className="call-path-controls" />
        </ReactFlow>
      </div>
    </div>
  )
}
