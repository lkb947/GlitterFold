import { useEffect, useMemo, useRef, useState } from 'react'
import MindMap from 'simple-mind-map'
import Export from 'simple-mind-map/src/plugins/Export.js'
import { ImageDown, Minus, Plus, Scan, Waypoints, GitBranch } from 'lucide-react'
import type { PMDoc } from '@shared/types'
import { buildMindMapData } from '@shared/outline'
import { errorMessage, useAppStore } from '../store'

let exportRegistered = false
try {
  if (!exportRegistered) {
    MindMap.usePlugin(Export)
    exportRegistered = true
  }
} catch {
  exportRegistered = true
}

type MapLayout = 'mindMap' | 'logicalStructure'

interface MindMapViewProps {
  content: PMDoc
  title: string
  onJumpToOutline: (nodeId: string) => void
}

const THEME_CONFIG = {
  backgroundColor: '#fbfaf7',
  lineColor: '#b9b2a3',
  lineWidth: 1.4,
  lineStyle: 'curve',
  rootLineKeepSameInCurve: true,
  fitPadding: 40,
  textAutoWrapWidth: 320,
  root: {
    fillColor: '#2f5d50',
    color: '#ffffff',
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
    fontSize: 17,
    fontWeight: 'bold',
    borderRadius: 8,
    paddingX: 20,
    paddingY: 10
  },
  second: {
    fillColor: '#eef3ef',
    color: '#26352f',
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
    fontSize: 15,
    fontWeight: 'bold',
    borderRadius: 6,
    borderColor: '#c7d6ce',
    borderWidth: 1,
    paddingX: 14,
    paddingY: 7
  },
  node: {
    fillColor: '#ffffff',
    color: '#3a3f3c',
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
    fontSize: 14,
    fontWeight: 'normal',
    borderRadius: 6,
    borderColor: '#d6d1c5',
    borderWidth: 1,
    paddingX: 12,
    paddingY: 6
  }
}

function safeTitle(title: string): string {
  return (title || '未命名文档').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '思维导图'
}

export function MindMapView({ content, title, onJumpToOutline }: MindMapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mindMapRef = useRef<any>(null)
  const [layout, setLayout] = useState<MapLayout>('mindMap')
  const [exporting, setExporting] = useState(false)
  const onJumpRef = useRef(onJumpToOutline)
  onJumpRef.current = onJumpToOutline

  const initialData = useMemo(() => buildMindMapData(content, title), [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let mindMap: any
    try {
      mindMap = new MindMap({
        el,
        data: initialData,
        layout,
        readonly: true,
        theme: 'default',
        themeConfig: THEME_CONFIG,
        fit: true,
        mousewheelAction: 'move',
        mousewheelZoomActionReverse: false,
        alwaysShowExpandBtn: true,
        enableShortcutOnlyWhenMouseInSvg: false,
        maxHistoryCount: 0
      })
      mindMapRef.current = mindMap
      mindMap.on('node_click', (node: any) => {
        const id = node?.nodeData?.data?.id ?? node?.getData?.('id')
        if (id && id !== 'root') onJumpRef.current(String(id))
      })
    } catch (err) {
      useAppStore.getState().toast(`思维导图渲染失败：${errorMessage(err)}`, 'error')
      return
    }
    const timer = setTimeout(() => {
      try {
        mindMap.view?.fit?.()
      } catch {
        // ignore fit failure
      }
    }, 120)

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        try {
          mindMapRef.current?.resize?.()
        } catch {
          // ignore resize failure
        }
      })
      observer.observe(el)
    }
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      mindMapRef.current = null
      try {
        mindMap?.destroy?.()
      } catch {
        // ignore destroy failure
      }
    }
  }, [])

  useEffect(() => {
    const mindMap = mindMapRef.current
    if (!mindMap) return
    const timer = setTimeout(() => {
      try {
        mindMap.updateData(buildMindMapData(content, title))
        setTimeout(() => {
          try {
            mindMap.view?.fit?.()
          } catch {
            // ignore
          }
        }, 80)
      } catch {
        // ignore invalid empty tree updates
      }
    }, 180)
    return () => clearTimeout(timer)
  }, [content, title])

  useEffect(() => {
    const mindMap = mindMapRef.current
    if (!mindMap) return
    try {
      mindMap.setLayout(layout)
      const timer = setTimeout(() => {
        try {
          mindMap.view?.fit?.()
        } catch {
          // ignore
        }
      }, 100)
      return () => clearTimeout(timer)
    } catch {
      return undefined
    }
  }, [layout])

  const zoom = (kind: 'in' | 'out' | 'fit') => {
    const view = mindMapRef.current?.view
    if (!view) return
    try {
      if (kind === 'in') view.enlarge()
      else if (kind === 'out') view.narrow()
      else view.fit()
    } catch {
      // ignore
    }
  }

  const exportMap = async (type: 'png' | 'svg') => {
    const mindMap = mindMapRef.current
    if (!mindMap || exporting) return
    setExporting(true)
    try {
      const data = await mindMap.export(type, false, safeTitle(title))
      if (!data) throw new Error('导图导出失败')
      const saved = await window.glitterfold.exporter.saveBinary(`${safeTitle(title)}.${type}`, String(data))
      if (saved) useAppStore.getState().toast(`已导出 ${type.toUpperCase()}：${saved}`, 'success')
    } catch (err) {
      useAppStore.getState().toast(`导出失败：${errorMessage(err)}`, 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="mindmap-view">
      <div className="mindmap-toolbar">
        <div className="segmented">
          <button className={layout === 'mindMap' ? 'is-active' : ''} onClick={() => setLayout('mindMap')} title="左右展开的导图">
            <Waypoints size={15} />
            导图
          </button>
          <button
            className={layout === 'logicalStructure' ? 'is-active' : ''}
            onClick={() => setLayout('logicalStructure')}
            title="向右展开的逻辑图"
          >
            <GitBranch size={15} />
            逻辑图
          </button>
        </div>
        <div className="tool-sep" />
        <div className="tool-group">
          <button className="tool-btn" title="缩小" onClick={() => zoom('out')}>
            <Minus size={16} />
          </button>
          <button className="tool-btn" title="适应画布" onClick={() => zoom('fit')}>
            <Scan size={16} />
          </button>
          <button className="tool-btn" title="放大" onClick={() => zoom('in')}>
            <Plus size={16} />
          </button>
        </div>
        <div className="tool-spacer" />
        <span className="mindmap-tip">滚轮平移 · Ctrl + 滚轮缩放 · 点击节点回到大纲</span>
        <button className="btn btn-soft btn-small" disabled={exporting} onClick={() => void exportMap('png')}>
          <ImageDown size={14} />
          导出 PNG
        </button>
        <button className="btn btn-soft btn-small" disabled={exporting} onClick={() => void exportMap('svg')}>
          <ImageDown size={14} />
          导出 SVG
        </button>
      </div>
      <div className="mindmap-canvas" ref={containerRef} />
    </div>
  )
}
