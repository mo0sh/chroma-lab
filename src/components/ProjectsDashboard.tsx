import React, { useRef, useState } from 'react';
import { Upload, Trash2, FolderOpen, ArrowLeft, Layers, Sparkles } from 'lucide-react';
import { ImageAsset, SavedProjectRecord } from '../types';

interface ProjectsDashboardProps {
  projects: SavedProjectRecord[];
  activeProjectId: string | null;
  starterSamples: ImageAsset[];
  onOpenProject: (project: SavedProjectRecord) => void;
  onDeleteProject: (id: string) => void;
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
  onCreateFromFile,
  onCreateFromSample,
  onCloseDashboard,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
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
        if (f && f.type.startsWith('image/')) {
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
              Each image is its own saved project with its layers, masks, drawings, and color grades.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {onCloseDashboard && (
              <button className="btn" onClick={onCloseDashboard}>
                <ArrowLeft size={13} /> Back to Editor
              </button>
            )}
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
          {/* Upload / New Project Card */}
          <button
            className={`project-new-card ${dragOver ? 'drag-over' : ''}`}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={22} />
            <span>New Project</span>
            <small>Click or drop a photo</small>
          </button>

          {projects.map((proj) => (
            <div
              key={proj.id}
              className={`project-card ${proj.id === activeProjectId ? 'current' : ''}`}
              onClick={() => onOpenProject(proj)}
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
                  <span>
                    <Layers size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                    {proj.layers.length}
                  </span>
                  <span>{formatRelativeDate(proj.updatedAt)}</span>
                </div>
              </div>

              <div className="project-actions">
                <button
                  className="btn xs active"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProject(proj);
                  }}
                >
                  <FolderOpen size={11} /> Open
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
          ))}
        </div>

        {/* Optional Starter Templates */}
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
