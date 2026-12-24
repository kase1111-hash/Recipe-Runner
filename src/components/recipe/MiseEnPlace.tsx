// Mise en Place Mode
// Phase 4 Smart Feature - Pre-cooking preparation checklist

import { useState, useMemo } from 'react';
import { Button, Card } from '../common';
import { findSubstitutions, type SubstitutionResult } from '../../services/substitutions';
import { categorizeIngredient, type IngredientCategory } from '../../services/ingredientCategories';
import { ProbePrep } from '../probes';
import { ScaleBar, WeighChip } from '../scale';
import { useScale, useWeighAction } from '../../contexts';
import { keyOf, weighTargets, type WeighTarget } from '../../services/ingredientWeights';
import { judge } from '../../services/weighing';
import type { Recipe, Ingredient } from '../../types';

interface MiseEnPlaceProps {
  recipe: Recipe;
  onComplete: () => void;
  onBack: () => void;
}

interface PrepItem extends Ingredient {
  id: string;
  gathered: boolean;
  prepped: boolean;
  substitution?: string;
  /** What it should weigh; null without a scale, or when a scale is no help */
  weight: WeighTarget | null;
}

/** What the cook did by hand. undefined: not touched, so the scale decides. */
type ByHand = Pick<PrepItem, 'substitution'> & Partial<Pick<PrepItem, 'gathered' | 'prepped'>>;

/** "Spooned into the cup and leveled": weighing makes that unnecessary */
const HOW_TO_FILL_A_CUP = /\b(?:spooned|level(?:l?ed)?|packed)\b/i;

type PrepCategory = 'proteins' | 'produce' | 'dairy' | 'pantry' | 'spices' | 'other';

// Eggs are prepped alongside the proteins here (the grocery list files them
// under dairy instead)
const PREP_CATEGORY: Record<IngredientCategory, PrepCategory> = {
  proteins: 'proteins',
  eggs: 'proteins',
  produce: 'produce',
  dairy: 'dairy',
  pantry: 'pantry',
  spices: 'spices',
  other: 'other',
};

const CATEGORY_LABELS: Record<PrepCategory, { label: string; icon: string }> = {
  proteins: { label: 'Proteins', icon: '🥩' },
  produce: { label: 'Produce', icon: '🥬' },
  dairy: { label: 'Dairy', icon: '🧈' },
  pantry: { label: 'Pantry', icon: '🥫' },
  spices: { label: 'Spices & Seasonings', icon: '🧂' },
  other: { label: 'Other', icon: '📦' },
};

// An item is ready once gathered and, if it has a prep step, prepped
function isReady(item: PrepItem): boolean {
  return item.gathered && (!item.prep || item.prepped);
}

export function MiseEnPlace({ recipe, onComplete, onBack }: MiseEnPlaceProps) {
  const [byHand, setByHand] = useState<Record<string, ByHand>>({});
  const { feed: scale, weighing } = useScale();
  const weigh = useWeighAction();
  const targets = useMemo(() => weighTargets(recipe), [recipe]);

  const prepItems = useMemo<PrepItem[]>(
    () =>
      recipe.ingredients.map((ing, idx) => {
        const id = `prep-${idx}`;
        const hand = byHand[id] ?? {};
        const weight = (scale && !hand.substitution && targets.find(({ key }) => key === keyOf(ing, idx))) || null;
        const weighed = weight && weighing.done[weight.key];
        // Once it's weighed it has been gathered, unless there isn't enough of it
        const enough = Boolean(weighed && judge(weighed.grams, weighed.target) !== 'short');
        return {
          ...ing,
          id,
          weight,
          substitution: hand.substitution,
          gathered: hand.gathered ?? enough,
          // Only meaningful for items with a prep step — items without one are
          // not pre-marked, so they can't inflate progress before anything is done
          prepped: hand.prepped ?? (enough && HOW_TO_FILL_A_CUP.test(ing.prep ?? '')),
        };
      }),
    [recipe, byHand, scale, targets, weighing.done]
  );
  const [showSubstitutions, setShowSubstitutions] = useState<string | null>(null);

  // Group ingredients by category
  const categorizedItems = useMemo(() => {
    const groups: Record<PrepCategory, PrepItem[]> = {
      proteins: [],
      produce: [],
      dairy: [],
      pantry: [],
      spices: [],
      other: [],
    };

    prepItems.forEach(item => {
      groups[PREP_CATEGORY[categorizeIngredient(item.item)]].push(item);
    });

    return groups;
  }, [prepItems]);

  const change = (id: string, changes: ByHand) =>
    setByHand((current) => ({ ...current, [id]: { ...current[id], ...changes } }));

  const setSubstitution = (item: PrepItem, sub: string) => {
    change(item.id, { substitution: sub });
    // Something else weighs something else
    if (item.weight) weigh({ type: 'skip', key: item.weight.key });
    setShowSubstitutions(null);
  };

  // Count real tasks only: one gather per ingredient, plus one prep per
  // ingredient that actually has a prep step
  const progress = useMemo(() => {
    const total = prepItems.reduce((acc, item) => acc + 1 + (item.prep ? 1 : 0), 0);
    if (total === 0) return 100; // Nothing to prepare
    const completed = prepItems.reduce((acc, item) => {
      return acc + (item.gathered ? 1 : 0) + (item.prep && item.prepped ? 1 : 0);
    }, 0);
    return Math.round((completed / total) * 100);
  }, [prepItems]);

  const allReady = prepItems.every(isReady);
  // The mistakes worth fixing before the oven is on
  const wrongWeights = prepItems.flatMap(({ item, weight }) => {
    const weighed = weight?.matters && weighing.done[weight.key];
    if (!weight?.matters || !weighed) return [];
    const verdict = judge(weighed.grams, weighed.target);
    if (verdict !== 'short' && verdict !== 'over') return [];
    return [`${item}: ${weighed.grams} g instead of ${weighed.target} g ${verdict === 'over' ? weight.matters.over : weight.matters.under}.`];
  });

  return (
    <div style={{ padding: 'var(--page-pad)', maxWidth: '800px', margin: '0 auto' }}>
      {scale && (
        <div className="scale-dock">
          <ScaleBar recipe={recipe} stepIndex={null} />
        </div>
      )}
      <header style={{ marginBottom: '1.5rem' }}>
        <Button variant="ghost" onClick={onBack} style={{ marginBottom: '1rem' }}>
          ← Back
        </Button>
        <h1
          style={{
            fontSize: '1.75rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            margin: '0 0 0.5rem',
          }}
        >
          Mise en Place
        </h1>
        <p style={{ color: 'var(--text-tertiary)', margin: 0 }}>
          "Everything in its place" - Gather and prep your ingredients before cooking
        </p>
      </header>

      {/* Progress Bar */}
      <div style={{ marginBottom: '2rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginBottom: '0.5rem',
          }}
        >
          <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Preparation Progress
          </span>
          <span style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>{progress}%</span>
        </div>
        <div
          style={{
            height: '0.5rem',
            background: 'var(--progress-track)',
            borderRadius: '9999px',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${progress}%`,
              background: progress === 100 ? 'var(--success)' : 'var(--accent-primary)',
              borderRadius: '9999px',
              transition: 'width 0.3s ease',
            }}
          />
        </div>
      </div>

      {/* Recipe Info */}
      <Card style={{ marginBottom: '1.5rem', padding: '1rem' }}>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 0.5rem' }}>
          {recipe.name}
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1rem', fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
          <span>🍽 {recipe.yield}</span>
          <span>⏱ {recipe.total_time}</span>
          <span>📋 {recipe.ingredients.length} ingredients</span>
        </div>
      </Card>

      <ProbePrep recipe={recipe} />

      {/* Equipment Check */}
      {recipe.equipment.length > 0 && (
        <Card style={{ marginBottom: '1.5rem', padding: '1rem' }}>
          <h3
            style={{
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              margin: '0 0 0.75rem',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
            }}
          >
            🔧 Equipment Needed
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {recipe.equipment.map((eq, idx) => (
              <span
                key={idx}
                style={{
                  padding: '0.25rem 0.75rem',
                  background: 'var(--bg-tertiary)',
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

      {/* Categorized Ingredients */}
      {Object.entries(categorizedItems).map(([category, items]) => {
        if (items.length === 0) return null;
        const { label, icon } = CATEGORY_LABELS[category as PrepCategory];

        return (
          <Card key={category} style={{ marginBottom: '1rem', padding: '1rem' }}>
            <h3
              style={{
                fontSize: '0.875rem',
                fontWeight: 600,
                color: 'var(--text-secondary)',
                margin: '0 0 0.75rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <span>{icon}</span>
              {label}
              <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                ({items.filter(isReady).length}/{items.length})
              </span>
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {items.map((item) => (
                <div
                  key={item.id}
                  style={{
                    position: 'relative', // The substitutes list lines up with the whole row
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '0.25rem 0.5rem',
                    padding: '0.75rem',
                    background: isReady(item) ? 'var(--success-bg)' : 'var(--bg-secondary)',
                    borderRadius: '0.5rem',
                    border: `1px solid ${isReady(item) ? 'var(--success-border)' : 'var(--border-primary)'}`,
                  }}
                >
                  <div style={{ flex: '1 1 9rem', minWidth: 0 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0 0.5rem' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {item.amount} {item.unit}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {item.substitution || item.item}
                      </span>
                      {item.substitution && (
                        <span
                          style={{
                            fontSize: '0.75rem',
                            color: 'var(--text-tertiary)',
                            textDecoration: 'line-through',
                          }}
                        >
                          (was: {item.item})
                        </span>
                      )}
                    </div>
                    {item.prep && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginTop: '0.25rem' }}>
                        Prep: {item.prep}
                      </div>
                    )}
                    {item.weight && <div style={{ marginTop: '0.375rem' }}><WeighChip target={item.weight} /></div>}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto' }}>
                    {/* Substitution button */}
                    <div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowSubstitutions(showSubstitutions === item.id ? null : item.id)}
                        style={{ fontSize: '0.75rem' }}
                        aria-label={`Substitutes for ${item.item}`}
                        aria-expanded={showSubstitutions === item.id}
                      >
                        🔄
                      </Button>
                      {showSubstitutions === item.id && (
                        <SubstitutionDropdown
                          ingredient={item.item}
                          fromRecipe={item.substitutes ?? []}
                          onSelect={(sub) => setSubstitution(item, sub)}
                          onClose={() => setShowSubstitutions(null)}
                        />
                      )}
                    </div>

                    {/* Gathered checkbox */}
                    <button
                      onClick={() => change(item.id, { gathered: !item.gathered })}
                      style={{
                        width: '2rem',
                        height: '2rem',
                        borderRadius: '0.375rem',
                        border: `2px solid ${item.gathered ? 'var(--success)' : 'var(--border-secondary)'}`,
                        background: item.gathered ? 'var(--success)' : 'var(--card-bg)',
                        color: 'var(--card-bg)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '0.875rem',
                      }}
                      title="Gathered"
                    >
                      {item.gathered ? '✓' : '📥'}
                    </button>

                    {/* Prepped checkbox */}
                    {item.prep && (
                      <button
                        onClick={() => change(item.id, { prepped: !item.prepped })}
                        style={{
                          width: '2rem',
                          height: '2rem',
                          borderRadius: '0.375rem',
                          border: `2px solid ${item.prepped ? 'var(--success)' : 'var(--border-secondary)'}`,
                          background: item.prepped ? 'var(--success)' : 'var(--card-bg)',
                          color: 'var(--card-bg)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.875rem',
                        }}
                        title="Prepped"
                      >
                        {item.prepped ? '✓' : '🔪'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        );
      })}

      {/* Action Button */}
      <div style={{ marginTop: '2rem', textAlign: 'center' }}>
        {wrongWeights.length > 0 && (
          <div
            role="alert"
            style={{
              marginBottom: '1rem', padding: '0.75rem 1rem', borderRadius: '0.5rem', textAlign: 'left',
              background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', color: 'var(--warning-text)',
            }}
          >
            {wrongWeights.map((text) => <p key={text} style={{ fontWeight: 600 }}>⚠️ {text[0].toUpperCase() + text.slice(1)}</p>)}
          </div>
        )}
        {allReady ? (
          <Button onClick={onComplete} style={{ minWidth: '200px' }}>
            ✓ Start Cooking!
          </Button>
        ) : (
          <div>
            <Button variant="secondary" onClick={onComplete} style={{ minWidth: '200px' }}>
              Skip to Cooking
            </Button>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginTop: '0.5rem' }}>
              {prepItems.filter(i => !i.gathered).length} items still to gather,{' '}
              {prepItems.filter(i => !i.prepped && i.prep).length} items still to prep
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// Substitution Dropdown Component
interface SubstitutionDropdownProps {
  ingredient: string;
  /** Alternatives the recipe itself names */
  fromRecipe: string[];
  onSelect: (sub: string) => void;
  onClose: () => void;
}

function SubstitutionDropdown({ ingredient, fromRecipe, onSelect, onClose }: SubstitutionDropdownProps) {
  // Create a minimal Ingredient object for the lookup
  const known: SubstitutionResult | null = findSubstitutions({
    item: ingredient,
    amount: '',
    unit: '',
    prep: null,
    optional: false,
    substitutes: [],
  });
  const substitutes = [
    ...fromRecipe.map((substitute) => ({ substitute, detail: 'Suggested by the recipe', dietaryTags: [] as string[] })),
    ...(known?.substitutes ?? []).map((sub) => ({ ...sub, detail: `${sub.ratio} • ${sub.notes}` })),
  ];

  return (
    <div
      style={{
        position: 'absolute',
        top: '100%',
        right: 0,
        zIndex: 100,
        width: 'min(320px, 100%)',
        background: 'var(--card-bg)',
        borderRadius: '0.5rem',
        boxShadow: 'var(--card-shadow-lg)',
        border: '1px solid var(--border-primary)',
        padding: '0.5rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '0.5rem',
          paddingBottom: '0.5rem',
          borderBottom: '1px solid var(--border-primary)',
        }}
      >
        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
          Substitutes for {ingredient}
        </span>
        <button
          onClick={onClose}
          aria-label="Close substitutes"
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--text-tertiary)',
          }}
        >
          ×
        </button>
      </div>

      {substitutes.length > 0 ? (
        <div style={{ maxHeight: '200px', overflow: 'auto' }}>
          {substitutes.map((sub, idx) => (
            <button
              key={idx}
              onClick={() => onSelect(sub.substitute)}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                padding: '0.5rem',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                borderRadius: '0.25rem',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
            >
              <div style={{ fontWeight: 500, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                {sub.substitute}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                {sub.detail}
              </div>
              {sub.dietaryTags && sub.dietaryTags.length > 0 && (
                <div style={{ display: 'flex', gap: '0.25rem', marginTop: '0.25rem' }}>
                  {sub.dietaryTags.map((tag: string) => (
                    <span
                      key={tag}
                      style={{
                        fontSize: '0.625rem',
                        padding: '0.125rem 0.375rem',
                        background: 'var(--info-bg)',
                        color: 'var(--accent-primary)',
                        borderRadius: '9999px',
                      }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </button>
          ))}
        </div>
      ) : (
        <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>
          No substitutions found for this ingredient
        </div>
      )}
    </div>
  );
}
