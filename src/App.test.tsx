// Editing and deleting through the whole app, with a real (in-memory) database
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import App from './App';
import { CookWatchProvider, ProbeProvider } from './contexts';
import { sampleRecipes } from './data/sampleCookbook';
import { db, deleteCookbook, deleteRecipe, getRecipe, updateCookbook, updateRecipe } from './db';
import type { Cookbook } from './types';

vi.mock('howler', () => ({ Howl: vi.fn(() => ({ play: vi.fn(), stop: vi.fn(), unload: vi.fn(), loop: vi.fn(), playing: vi.fn() })) }));

const chicken = { ...sampleRecipes.find(({ name }) => name === 'Classic Roast Chicken')!, id: 'chicken', cookbook_id: 'book' };
const heading = (name: string) => screen.findByRole('heading', { name, level: 1 });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
let confirm: MockInstance<typeof window.confirm>;

async function open(path: string) {
  window.history.replaceState(null, '', path);
  render(
    <ProbeProvider>
      <CookWatchProvider>
        <App />
      </CookWatchProvider>
    </ProbeProvider>
  );
}

beforeEach(async () => {
  vi.stubGlobal('EventSource', class { close() {} addEventListener() {} });
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('No server')));
  confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  for (const table of db.tables) await table.clear();
  await db.cookbooks.bulkAdd(['book', 'other'].map((id) => ({ id, title: `The ${id}`, description: '', author: '', category: 'cooking', created_at: '', modified_at: '' }) as Cookbook));
  await db.recipes.bulkAdd([chicken, { ...chicken, id: 'soup', name: 'Soup' }]);
});
afterEach(() => vi.unstubAllGlobals());

describe('editing', () => {
  it('saves a recipe and goes back to its page, one Back away from the cookbook', async () => {
    await open('/cookbook/book');
    fireEvent.click(await screen.findByText('Soup'));
    await heading('Soup');
    click('Edit this recipe');
    await heading('Edit Recipe');
    expect(window.location.pathname).toBe('/cookbook/book/soup/edit');
    fireEvent.change(screen.getByLabelText('Recipe Name'), { target: { value: 'Broth' } });
    click('Save Changes');
    await heading('Broth');
    expect(await getRecipe('soup')).toMatchObject({ name: 'Broth' });
    await waitFor(() => expect(window.location.pathname).toBe('/cookbook/book/soup'));
    window.history.back();
    await heading('The book');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before Back throws away what was typed', async () => {
    await open('/cookbook/book/soup');
    await heading('Soup');
    click('Edit this recipe');
    await heading('Edit Recipe');
    fireEvent.change(screen.getByLabelText('Recipe Name'), { target: { value: 'Broth' } });

    confirm.mockReturnValue(false);
    window.history.back();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Recipe Name')).toHaveValue('Broth');
    expect(window.location.pathname).toBe('/cookbook/book/soup/edit');

    confirm.mockReturnValue(true);
    window.history.back();
    await heading('Soup');
    expect(await getRecipe('soup')).toMatchObject({ name: 'Soup' });
  });

  it('shows edits from another device on the open page', async () => {
    await open('/cookbook/book/soup');
    await heading('Soup');
    await updateRecipe('soup', { name: 'Stew', yield: '12 bowls' });
    await heading('Stew');
    expect(screen.getByText('12 bowls')).toBeInTheDocument();
  });

  it('renames a cookbook', async () => {
    await open('/cookbook/book');
    await heading('The book');
    await updateCookbook('book', { author: 'Set on another device' });
    click('Edit this cookbook');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Sundays' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save Changes' }));
    await heading('Sundays');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.cookbooks.get('book')).toMatchObject({ title: 'Sundays', author: 'Set on another device' });
  });
});

describe('deleting', () => {
  it('deletes a recipe after asking', async () => {
    await updateRecipe('soup', { cook_history: [{ date: '2026-01-01', completed: true, notes: '', adjustments: [], rating: 5 }] });
    await open('/cookbook/book/soup');
    await heading('Soup');
    confirm.mockReturnValue(false);
    click('Delete this recipe');
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/“Soup”.*all your devices, together with the cook you saved/s));
    expect(await getRecipe('soup')).toBeDefined();

    confirm.mockReturnValue(true);
    click('Delete this recipe');
    await heading('The book');
    expect(screen.queryByText('Soup')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(await db.recipes.toCollection().primaryKeys()).toEqual(['chicken']);
  });

  it('deletes a cookbook with its recipes after asking', async () => {
    await open('/cookbook/book');
    await heading('The book');
    click('Delete this cookbook');
    await screen.findByText('The other');
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/“The book” and the 2 recipes in it/));
    expect(await db.cookbooks.toCollection().primaryKeys()).toEqual(['other']);
    expect(await db.recipes.count()).toBe(0);
    expect(window.location.pathname).toBe('/');
  });

  it('leaves the page of something deleted on another device', async () => {
    await open('/cookbook/book/soup');
    await heading('Soup');
    await deleteRecipe('soup');
    await heading('The book');
    expect(screen.getByRole('status')).toHaveTextContent('“Soup” was deleted on another device.');
    await deleteCookbook('book');
    await screen.findByText('The other');
    expect(screen.getByRole('status')).toHaveTextContent('“The book” was deleted on another device.');
  });

  it('lets a cook go on when its cookbook is deleted on another device', async () => {
    await open('/cookbook/book/chicken');
    await heading('Classic Roast Chicken');
    click(/Start Cooking/);
    for (const box of await screen.findAllByRole('checkbox')) fireEvent.click(box);
    click(/Start Cooking/);
    fireEvent.click((await screen.findAllByRole('button', { name: /Skip to Cooking|Start Cooking!/ }))[0]);
    await screen.findByText(/Step 1 of/);
    await deleteCookbook('book');
    click(/Next/);
    expect(await screen.findByText(/Step 2 of/)).toBeInTheDocument();

    // Leave the cook, and come back to it
    click(/Exit/);
    const bar = await screen.findByRole('region', { name: 'Cooking now' });
    fireEvent.click(within(bar).getAllByRole('button')[0]);
    expect(await screen.findByText(/Step 2 of/)).toBeInTheDocument();
    for (let i = 0; i < chicken.steps.length - 2; i++) click(/Next/);
    click(/Done/);
    fireEvent.click(await screen.findByRole('button', { name: 'Save & Finish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This recipe has been deleted');
  });
});
