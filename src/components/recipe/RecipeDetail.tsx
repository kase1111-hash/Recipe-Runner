// Recipe Detail Component
// Phase 5 Feature - View recipe with cook history

import { useState } from 'react';
import { Button, Card, DifficultyBadge, PageActions, ShareButton } from '../common';
import { exportRecipe, downloadAsFile, copyToClipboard } from '../../services/export';
import { addRecipeToShoppingList } from '../../services/shoppingList';
import { useProbes } from '../../contexts';
import { ProbePlanCard, probeResultText } from '../probes';
import type { Recipe } from '../../types';
import { CourseTypeLabels } from '../../types';

interface RecipeDetailProps {
  recipe: Recipe;
  onStartCooking: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onBack: () => void;
}

type Tab = 'overview' | 'ingredients' | 'history';

/** Short-lived status line; errors are styled differently from successes */
interface Feedback {
  text: string;
  isError: boolean;
}

export function RecipeDetail({ recipe, onStartCooking, onEdit, onDelete, onBack }: RecipeDetailProps) {
  const { unit } = useProbes();
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [showExport, setShowExport] = useState(false);
  const [exportMessage, setExportMessage] = useState<Feedback | null>(null);
  const [shoppingMessage, setShoppingMessage] = useState<Feedback | null>(null);

  const handleAddToShoppingList = async () => {
    try {
      const { count, updated } = await addRecipeToShoppingList(recipe);
      const noun = count === 1 ? 'ingredient' : 'ingredients';
      setShoppingMessage({
        text: updated
          ? `Updated shopping list (${count} ${noun} from this recipe)`
          : `Added ${count} ${noun} to shopping list`,
        isError: false,
      });
    } catch {
      setShoppingMessage({ text: 'Could not add to shopping list', isError: true });
    }
    setTimeout(() => setShoppingMessage(null), 3000);
  };

  const cookCount = recipe.cook_history.length;
  // Unrated cooks (rating 0) shouldn't drag the average down
  const ratings = recipe.cook_history.map((h) => h.rating).filter((r) => r > 0);
  const avgRating = ratings.length > 0
    ? ratings.reduce((acc, r) => acc + r, 0) / ratings.length
    : 0;
  const lastCooked = cookCount > 0
    ? new Date(recipe.cook_history[recipe.cook_history.length - 1].date)
    : null;

  const handleExport = async (format: 'json' | 'markdown' | 'text') => {
    const content = exportRecipe(recipe, { format, includeHistory: true, includeNotes: true });
    const extension = format === 'json' ? 'json' : format === 'markdown' ? 'md' : 'txt';
    const mimeType = format === 'json' ? 'application/json' : 'text/plain';
    const filename = `${recipe.name.toLowerCase().replace(/\s+/g, '-')}.${extension}`;
    downloadAsFile(content, filename, mimeType);
    setExportMessage({ text: `Downloaded ${filename}`, isError: false });
    setTimeout(() => setExportMessage(null), 3000);
  };

  const handleCopyRecipe = async () => {
    try {
      const content = exportRecipe(recipe, { format: 'text', includeNotes: true });
      await copyToClipboard(content);
      setExportMessage({ text: 'Copied to clipboard!', isError: false });
    } catch {
      // Clipboard API is missing on plain-http origins, or permission was denied
      setExportMessage({ text: 'Could not copy to clipboard - try exporting as a file instead', isError: true });
    }
    setTimeout(() => setExportMessage(null), 4000);
  };

  return (
    <div style={{ padding: 'var(--page-pad)', maxWidth: '900px', margin: '0 auto' }}>
      <header style={{ marginBottom: '1.5rem' }}>
        <PageActions backLabel="← Back" onBack={onBack} thing="recipe" onEdit={onEdit} onDelete={onDelete} />

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1.25rem' }}>
          <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
            <h1
              style={{
                fontSize: '2rem',
                fontWeight: 700,
                color: 'var(--text-primary)',
                margin: '0 0 0.5rem',
              }}
            >
              {recipe.name}
            </h1>
            <p style={{ color: 'var(--text-tertiary)', margin: '0 0 0.75rem' }}>
              {recipe.description}
            </p>

            {/* Course Type & Cuisine Badges */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
              {recipe.course_type && CourseTypeLabels[recipe.course_type] && (
                <span
                  style={{
                    fontSize: '0.75rem',
                    padding: '0.25rem 0.75rem',
                    background: 'var(--accent-light)',
                    borderRadius: '9999px',
                    color: 'var(--accent-primary)',
                    fontWeight: 500,
                  }}
                >
                  {CourseTypeLabels[recipe.course_type].icon} {CourseTypeLabels[recipe.course_type].label}
                </span>
              )}
              {recipe.cuisine && (
                <span
                  style={{
                    fontSize: '0.75rem',
                    padding: '0.25rem 0.75rem',
                    background: 'var(--info-bg)',
                    borderRadius: '9999px',
                    color: 'var(--accent-primary)',
                  }}
                >
                  {recipe.cuisine}
                </span>
              )}
            </div>

            {/* Quick Stats */}
            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>⏱</span>
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  {recipe.total_time}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>🍽</span>
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  {recipe.yield}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>📋</span>
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  {recipe.steps.length} steps
                </span>
              </div>
              {recipe.safe_temp && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span>🌡️</span>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                    {recipe.safe_temp.value}{recipe.safe_temp.unit}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.75rem' }}>
            <DifficultyBadge score={recipe.difficulty} />
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <Button variant="secondary" onClick={handleAddToShoppingList} title="Add all ingredients to your shopping list">
                🛒 Add to Shopping List
              </Button>
              <ShareButton recipe={recipe} />
              <Button onClick={onStartCooking}>
                Start Cooking →
              </Button>
            </div>
            {shoppingMessage && (
              <div
                role={shoppingMessage.isError ? 'alert' : 'status'}
                style={{ fontSize: '0.8125rem', color: shoppingMessage.isError ? 'var(--error)' : 'var(--success)' }}
              >
                {shoppingMessage.text}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Cook Stats Card */}
      {cookCount > 0 && (
        <Card style={{ marginBottom: '1.5rem', padding: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
            <div>
              <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                {cookCount}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                Times Cooked
              </div>
            </div>
            {avgRating > 0 && (
              <div>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {'⭐'.repeat(Math.round(avgRating))}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Avg Rating ({avgRating.toFixed(1)})
                </div>
              </div>
            )}
            {lastCooked && (
              <div>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {lastCooked.toLocaleDateString()}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Last Cooked
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      <ProbePlanCard recipe={recipe} />

      {/* Tabs */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.25rem',
          marginBottom: '1rem',
          borderBottom: '1px solid var(--border-primary)',
        }}
      >
        {(['overview', 'ingredients', 'history'] as Tab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              padding: '0.75rem',
              fontSize: '0.875rem',
              fontWeight: 500,
              color: activeTab === tab ? 'var(--accent-primary)' : 'var(--text-tertiary)',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === tab ? '2px solid var(--accent-primary)' : '2px solid transparent',
              cursor: 'pointer',
              textTransform: 'capitalize',
            }}
          >
            {tab}
            {tab === 'history' && cookCount > 0 && ` (${cookCount})`}
          </button>
        ))}

        {/* Export button */}
        <div style={{ marginLeft: 'auto', position: 'relative' }}>
          <Button variant="ghost" size="sm" onClick={() => setShowExport(!showExport)}>
            📤 Export
          </Button>
          {showExport && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                background: 'var(--card-bg)',
                borderRadius: '0.5rem',
                boxShadow: 'var(--card-shadow-lg)',
                border: '1px solid var(--border-primary)',
                padding: '0.5rem',
                zIndex: 100,
                minWidth: '150px',
              }}
            >
              <button
                onClick={() => { handleExport('markdown'); setShowExport(false); }}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '0.5rem',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  color: 'var(--text-primary)',
                }}
              >
                📄 Markdown
              </button>
              <button
                onClick={() => { handleExport('json'); setShowExport(false); }}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '0.5rem',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  color: 'var(--text-primary)',
                }}
              >
                📋 JSON
              </button>
              <button
                onClick={() => { handleExport('text'); setShowExport(false); }}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '0.5rem',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  color: 'var(--text-primary)',
                }}
              >
                📝 Text
              </button>
              <hr style={{ margin: '0.5rem 0', border: 'none', borderTop: '1px solid var(--border-primary)' }} />
              <button
                onClick={() => { handleCopyRecipe(); setShowExport(false); }}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '0.5rem',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  color: 'var(--text-primary)',
                }}
              >
                📋 Copy to clipboard
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Export message */}
      {exportMessage && (
        <div
          role={exportMessage.isError ? 'alert' : 'status'}
          style={{
            padding: '0.75rem',
            background: exportMessage.isError ? 'var(--error-bg)' : 'var(--success-bg)',
            color: exportMessage.isError ? 'var(--error-text)' : 'var(--success-text)',
            borderRadius: '0.375rem',
            marginBottom: '1rem',
            fontSize: '0.875rem',
          }}
        >
          {exportMessage.isError ? '⚠️' : '✓'} {exportMessage.text}
        </div>
      )}

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div>
          {/* Equipment */}
          {recipe.equipment.length > 0 && (
            <Card style={{ marginBottom: '1rem', padding: '1rem' }}>
              <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
                🔧 Equipment
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {recipe.equipment.map((eq, idx) => (
                  <span
                    key={idx}
                    style={{
                      padding: '0.25rem 0.75rem',
                      background: 'var(--bg-secondary)',
                      borderRadius: '9999px',
                      fontSize: '0.875rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {eq}
                  </span>
                ))}
              </div>
            </Card>
          )}

          {recipe.notes?.trim() && (
            <Card style={{ marginBottom: '1rem', padding: '1rem' }}>
              <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
                📝 Notes
              </h3>
              <p style={{ fontSize: '0.9375rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>{recipe.notes}</p>
            </Card>
          )}

          {/* Steps Preview */}
          <Card style={{ padding: '1rem' }}>
            <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
              📋 Steps Overview
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {recipe.steps.map((step) => (
                <div
                  key={step.index}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.75rem',
                    padding: '0.5rem',
                    background: 'var(--bg-secondary)',
                    borderRadius: '0.375rem',
                  }}
                >
                  <span
                    style={{
                      width: '1.5rem',
                      height: '1.5rem',
                      borderRadius: '50%',
                      background: step.type === 'passive' ? 'var(--info-bg)' : 'var(--success-bg)',
                      color: step.type === 'passive' ? 'var(--accent-primary)' : 'var(--success-text)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {step.index + 1}
                  </span>
                  <div>
                    <div style={{ fontWeight: 500, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                      {step.title}
                    </div>
                    {step.time_display && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {step.time_display} • {step.type}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'ingredients' && (
        <Card style={{ padding: '1rem' }}>
          <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
            🥬 Ingredients ({recipe.ingredients.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {recipe.ingredients.map((ing, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  padding: '0.5rem',
                  borderBottom: idx < recipe.ingredients.length - 1 ? '1px solid var(--border-primary)' : 'none',
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--text-secondary)', minWidth: '80px' }}>
                  {ing.amount} {ing.unit}
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {ing.item}
                  {ing.prep && <span style={{ color: 'var(--text-tertiary)' }}>, {ing.prep}</span>}
                </span>
                {ing.optional && (
                  <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    optional
                  </span>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {activeTab === 'history' && (
        <div>
          {cookCount === 0 ? (
            <Card style={{ textAlign: 'center', padding: '3rem' }}>
              <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📊</div>
              <h3 style={{ color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}>No Cook History Yet</h3>
              <p style={{ color: 'var(--text-tertiary)', marginBottom: '1rem' }}>
                Start cooking to track your progress!
              </p>
              <Button onClick={onStartCooking}>Start Cooking</Button>
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {[...recipe.cook_history].reverse().map((entry, idx) => (
                <Card key={idx} style={{ padding: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {new Date(entry.date).toLocaleDateString('en-US', {
                          weekday: 'long',
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric',
                        })}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {entry.completed ? '✓ Completed' : '◐ Partially completed'}
                      </div>
                    </div>
                    {entry.rating > 0 && (
                      <div style={{ color: '#fbbf24' }}>
                        {'⭐'.repeat(entry.rating)}
                      </div>
                    )}
                  </div>

                  {entry.probe_results && entry.probe_results.length > 0 && (
                    <ul style={{ margin: '0.75rem 0 0', padding: 0, listStyle: 'none', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                      {entry.probe_results.map((result, i) => (
                        <li key={i}>🌡️ {probeResultText(result, unit)}</li>
                      ))}
                    </ul>
                  )}

                  {entry.adjustments.length > 0 && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
                        Adjustments:
                      </div>
                      <ul style={{ margin: 0, paddingLeft: '1rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                        {entry.adjustments.map((adj, i) => (
                          <li key={i}>{adj}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {entry.notes && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
                        Notes:
                      </div>
                      <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                        {entry.notes}
                      </p>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tags */}
      {recipe.tags.length > 0 && (
        <div style={{ marginTop: '1.5rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {recipe.tags.map((tag) => (
              <span
                key={tag}
                style={{
                  fontSize: '0.75rem',
                  padding: '0.25rem 0.75rem',
                  background: 'var(--accent-light)',
                  color: 'var(--accent-primary)',
                  borderRadius: '9999px',
                }}
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
