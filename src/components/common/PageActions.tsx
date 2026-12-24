import { Button } from './Button';

interface PageActionsProps {
  backLabel: string;
  onBack: () => void;
  /** What Edit and Delete are about, for screen readers */
  thing: string;
  onEdit: () => void;
  onDelete: () => void;
}

/** The row on top of a page: back on the left, edit and delete on the right */
export function PageActions({ backLabel, onBack, thing, onEdit, onDelete }: PageActionsProps) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem', marginBottom: '1rem' }}>
      <Button variant="ghost" onClick={onBack} style={{ marginRight: 'auto' }}>
        {backLabel}
      </Button>
      <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`Edit this ${thing}`}>
        ✏️ Edit
      </Button>
      <Button variant="ghost" size="sm" onClick={onDelete} aria-label={`Delete this ${thing}`}>
        🗑️ Delete
      </Button>
    </div>
  );
}
