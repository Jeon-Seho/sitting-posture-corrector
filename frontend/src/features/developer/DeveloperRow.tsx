import type { ReactNode } from 'react'

/**
 * One line of the developer tools page, shaped like a settings row: name and a short
 * description on the left, the controls on the right. `real` marks tools that use the
 * actual app screens or devices instead of a synthetic preview.
 */
export function DeveloperRow({ name, description, real = false, children }: {
  name: string; description?: ReactNode; real?: boolean; children?: ReactNode
}) {
  return <div className="dev-row" data-dev-row={name}>
    <div className="dev-row-text">
      <div className="dev-row-name">{name}{real && <span className="dev-real">실제</span>}</div>
      {description && <div className="dev-row-desc">{description}</div>}
    </div>
    {children && <div className="dev-row-actions">{children}</div>}
  </div>
}
