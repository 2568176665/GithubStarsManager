import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { GistDetailModal } from './GistDetailModal';
import type { Gist } from '../types';

vi.mock('../store/useAppStore', () => ({
  useAppStore: (selector: (s: unknown) => unknown) =>
    selector({
      updateGist: vi.fn(),
      themeMode: 'light',
      systemTheme: 'light',
      gists: [],
      starredGists: [],
      gistSearchResults: [],
    }),
}));

vi.mock('../features/gists/hooks/useGistActions', () => ({
  useGistActions: () => ({
    fetchGistFileRaw: vi.fn(),
  }),
}));

vi.mock('../hooks/useDialog', () => ({
  useDialog: () => ({
    toast: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  }),
}));

vi.mock('../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

const makeGist = (filename: string, content: string, language: string | null): Gist => ({
  id: 'g-1',
  description: 'Enhanced demo',
  public: false,
  html_url: 'https://gist.github.com/octocat/g-1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  comments: 0,
  owner: { login: 'octocat', avatar_url: '' },
  files: {
    [filename]: {
      filename,
      type: 'text/plain',
      language,
      size: content.length,
      truncated: false,
      content,
    },
  },
});

describe('GistDetailModal enhanced integrations', () => {
  it('switches SVG file to sandboxed iframe preview', () => {
    const svgGist = makeGist(
      'icon.svg',
      '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8" /></svg>',
      'SVG',
    );
    render(<GistDetailModal gist={svgGist} isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByText('gistPreview.mode-preview'));
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('sandbox')).toBe('');
  });

  it('renders interactive template variable inputs and substitutes values', () => {
    const tplGist = makeGist('deploy.sh', 'echo "Hello {{name:world}} from {{env}}"', 'Shell');
    render(<GistDetailModal gist={tplGist} isOpen onClose={vi.fn()} />);

    expect(screen.getByText('{{name}}')).toBeTruthy();
    expect(screen.getByText('{{env}}')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('world'), { target: { value: 'Antigravity' } });
    const code = document.querySelector('pre code');
    expect(code?.textContent).toBe('echo "Hello Antigravity from {{env}}"');
  });
});
