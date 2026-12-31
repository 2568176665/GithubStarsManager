import React from 'react';

interface WorkspacePageHeaderProps {
  title: string;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}

export const WorkspacePageHeader: React.FC<WorkspacePageHeaderProps> = ({
  title,
  description,
  meta,
  actions,
}) => (
  <header className="app-workspace-page-header">
    <div className="app-workspace-page-header-copy">
      <div className="app-workspace-title-row">
        <h1 className="app-workspace-title">{title}</h1>
        {meta && <div className="app-workspace-meta">{meta}</div>}
      </div>
      {description && <p className="app-workspace-description">{description}</p>}
    </div>
    {actions && <div className="app-workspace-page-actions">{actions}</div>}
  </header>
);
