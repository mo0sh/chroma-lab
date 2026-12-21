import React, { useRef, useState } from 'react';
import {
  Upload,
  Trash2,
  FolderOpen,
  ArrowLeft,
  Layers,
  Sparkles,
  Download,
  FileUp,
} from 'lucide-react';
import { ImageAsset, ProjectMeta } from '../types';

interface ProjectsDashboardProps {
  /** Metadata only (projectMeta store); full records are fetched by id on open / export. */
  projects: ProjectMeta[];
  activeProjectId: string | null;
  starterSamples: ImageAsset[];
  onOpenProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onExportProjectJson: (id: string) => void;
  onImportProjectJson: (file: File) => void;
  onCreateFromFile: (file: File) => void;
  onCreateFromSample: (sample: ImageAsset) => void;
  onCloseDashboard?: () => void;
}

function formatRelativeDate(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({
  projects,
  activeProjectId,
  starterSamples,
  onOpenProject,
  onDeleteProject,
  onExportProjectJson,
  onImportProjectJson,
  onCreateFromFile,
  onCreateFromSample,
  onCloseDashboard,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  return (
    <div
      className="dashboard-view"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (!f) return;
        if (f.name.toLowerCase().endsWith('.json')) {
          onImportProjectJson(f);
        } else if (f.type.startsWith('image/')) {
          onCreateFromFile(f);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onCreateFromFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportProjectJson(f);
          e.target.value = '';
        }}
      />

      <div className="dashboard-inner">
        <div className="dashboard-header">
          <div>
            <div className="brand" style={{ fontSize: 16 }}>
              <div className="brand-dots">
                <span className="r" />
                <span className="g" />
                <span className="b" />
              </div>
              CHROMA//LAB <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>PROJECTS</span>
            </div>
            <p className="dashboard-sub">
              Stored locally in your browser (IndexedDB), or export/import portable <code>.chromalab.json</code> project containers.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {onCloseDashboard && (
              <button className="btn" onClick={onCloseDashboard}>
                <ArrowLeft size={13} /> Back to Editor
              </button>
            )}
            <button
              className="btn"
              onClick={() => jsonInputRef.current?.click()}
              title="Import a saved .chromalab.json project file"
            >
              <FileUp size={13} /> Import .json
            </button>
            <button className="btn primary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} /> New Project from Photo
            </button>
          </div>
        </div>

        {/* Saved Projects Grid */}
        <div className="dashboard-section-label">
          Saved Projects ({projects.length})
        </div>

        <div className="project-grid">
          <button
            className={`project-new-card ${dragOver ? 'drag-over' : ''}`}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={22} />
            <span>New Project</span>
            <small>Click or drop photo / .json</small>
          </button>

          {projects.map((proj) => (
            <div
              key={proj.id}
              className={`project-card ${proj.id === activeProjectId ? 'current' : ''}`}
              onClick={() => onOpenProject(proj.id)}
            >
              <div className="project-thumb-wrap">
                <img src={proj.thumbnailDataUrl} alt={proj.name} className="project-thumb" />
                {proj.id === activeProjectId && <span className="project-badge">ACTIVE</span>}
              </div>

              <div className="project-body">
                <div className="project-title" title={proj.name}>
                  {proj.name}
                </div>
                <div className="project-meta">
                  <span>
                    {proj.width}×{proj.height}
                  </span>
                  {proj.layerCount !== undefined && (
                    <span>
                      <Layers size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                      {proj.layerCount}
                    </span>
                  )}
                  <span>{formatRelativeDate(proj.updatedAt)}</span>
                </div>
              </div>

              <div className="project-actions">
                <button
                  className="btn xs active"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProject(proj.id);
                  }}
                >
                  <FolderOpen size={11} /> Open
                </button>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    className="icon-btn-tiny"
                    onClick={(e) => {
                      e.stopPropagation();
                      onExportProjectJson(proj.id);
                    }}
                    title="Download portable .chromalab.json container"
                  >
                    <Download size={13} />
                  </button>
                  <button
                    className="icon-btn-tiny danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteProject(proj.id);
                    }}
                    title="Delete project"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Starter Sample Scenes */}
        <div className="dashboard-section-label" style={{ marginTop: 28 }}>
          <Sparkles size={11} /> Start from a Sample Scene
        </div>
        <div className="starter-row">
          {starterSamples.map((s) => (
            <button
              key={s.id}
              className="starter-card"
              onClick={() => onCreateFromSample(s)}
            >
              <img src={s.thumbnailUrl} alt={s.name} />
              <span>{s.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
