import React, { useMemo, useState } from 'react';
import { ExternalLink, Network } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAppStore, getAllCategories } from '../store/useAppStore';
import { useShallow } from 'zustand/react/shallow';
import { Switch } from './ui/switch';
import { Badge } from './ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  buildStarGraphData,
  computeGraphBounds,
  stepStarGraphLayout,
} from '../features/repositories/application/starGraph';

interface RepositoryGraphModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RepositoryGraphModal: React.FC<RepositoryGraphModalProps> = ({ isOpen, onClose }) => {
  const t = useT('repositories');
  const [includeCategoryEdges, setIncludeCategoryEdges] = useState(true);
  const [includeLanguageEdges, setIncludeLanguageEdges] = useState(true);
  const [includeTopicEdges, setIncludeTopicEdges] = useState(false);
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const {
    repositories,
    language,
    customCategories,
    hiddenDefaultCategoryIds,
    defaultCategoryOverrides,
  } = useAppStore(
    useShallow((state) => ({
      repositories: state.repositories,
      language: state.language,
      customCategories: state.customCategories,
      hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
      defaultCategoryOverrides: state.defaultCategoryOverrides,
    })),
  );

  const allCategories = useMemo(
    () =>
      getAllCategories(customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides),
    [customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides],
  );

  const layout = useMemo(() => {
    if (!isOpen) return null;
    const graph = buildStarGraphData(repositories, allCategories, {
      includeCategoryEdges,
      includeTagEdges: false,
      includeTopicEdges,
      includeLanguageEdges,
      orphansOnly,
      foldedRepoCap: 160,
      maxAutoFoldRepos: 160,
    });
    for (let i = 0; i < 40; i += 1) {
      stepStarGraphLayout(graph.nodes, graph.edges, { damping: Math.max(0.5, 0.9 - i * 0.008) });
    }
    const bounds = computeGraphBounds(graph.nodes);
    const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
    return { graph, bounds, nodeById };
  }, [
    allCategories,
    includeCategoryEdges,
    includeLanguageEdges,
    includeTopicEdges,
    isOpen,
    orphansOnly,
    repositories,
  ]);

  const selectedNode = layout && selectedNodeId ? layout.nodeById.get(selectedNodeId) ?? null : null;
  const selectedRepo = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== 'repository' || !selectedNode.repoId) return null;
    return repositories.find((repo) => repo.id === selectedNode.repoId) ?? null;
  }, [repositories, selectedNode]);

  const pad = 40;
  const viewBox = layout
    ? `${layout.bounds.minX - pad} ${layout.bounds.minY - pad} ${Math.max(200, layout.bounds.width + pad * 2)} ${Math.max(200, layout.bounds.height + pad * 2)}`
    : '-100 -100 200 200';

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Network className="h-5 w-5 text-muted-foreground" />
            {t('starGraph.title')}
          </DialogTitle>
          <DialogDescription>{t('starGraph.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <Switch checked={includeCategoryEdges} onCheckedChange={setIncludeCategoryEdges} />
                <span>{t('starGraph.edge-category')}</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <Switch checked={includeLanguageEdges} onCheckedChange={setIncludeLanguageEdges} />
                <span>{t('starGraph.edge-language')}</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <Switch checked={includeTopicEdges} onCheckedChange={setIncludeTopicEdges} />
                <span>{t('starGraph.edge-topic')}</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <Switch checked={orphansOnly} onCheckedChange={setOrphansOnly} />
                <span>{t('starGraph.orphans-only')}</span>
              </label>
            </div>
            {layout && (
              <div className="flex items-center gap-2 tabular-nums">
                <Badge variant="secondary">
                  {t('starGraph.nodes-count', { count: layout.graph.nodes.length })}
                </Badge>
                <Badge variant="outline">
                  {t('starGraph.edges-count', { count: layout.graph.edges.length })}
                </Badge>
              </div>
            )}
          </div>

          {layout && layout.graph.nodes.length > 0 ? (
            <div className="rounded-lg border border-border bg-background overflow-hidden">
              <svg
                viewBox={viewBox}
                className="h-[420px] w-full select-none"
                role="img"
                aria-label={t('starGraph.title')}
              >
                <g opacity={0.35}>
                  {layout.graph.edges.map((edge) => {
                    const source = layout.nodeById.get(edge.source);
                    const target = layout.nodeById.get(edge.target);
                    if (!source || !target) return null;
                    const highlighted =
                      selectedNodeId === edge.source || selectedNodeId === edge.target;
                    return (
                      <line
                        key={edge.id}
                        x1={source.x}
                        y1={source.y}
                        x2={target.x}
                        y2={target.y}
                        stroke={highlighted ? '#3b82f6' : '#94a3b8'}
                        strokeWidth={highlighted ? 2 : 1}
                        strokeOpacity={highlighted ? 0.9 : 0.45}
                      />
                    );
                  })}
                </g>
                <g>
                  {layout.graph.nodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    return (
                      <g
                        key={node.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedNodeId(node.id)}
                      >
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={node.radius}
                          fill={node.color}
                          stroke={isSelected ? '#0f172a' : '#ffffff'}
                          strokeWidth={isSelected ? 2.5 : 1}
                        />
                        {(node.kind !== 'repository' || isSelected) && (
                          <text
                            x={node.x}
                            y={node.y + node.radius + 11}
                            textAnchor="middle"
                            fontSize={10}
                            fill="currentColor"
                          >
                            {node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
              {t('starGraph.empty')}
            </div>
          )}

          {selectedNode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs">
              <div className="space-y-0.5 min-w-0">
                <div className="font-medium text-foreground truncate">{selectedNode.label}</div>
                <div className="text-muted-foreground">
                  {selectedNode.kind} · {t('starGraph.degree', { count: selectedNode.degree })}
                </div>
              </div>
              {selectedRepo && (
                <a
                  href={selectedRepo.html_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  GitHub
                </a>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
