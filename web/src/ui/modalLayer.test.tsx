// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SCROLL_LOCK_CLASS, useModalLayer, useStepFocus } from './modalLayer';

afterEach(cleanup);

function Layer({ active }: { active: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useModalLayer(ref, active);
  return (
    <section ref={ref} tabIndex={-1} aria-label="layer">
      <button type="button">inside</button>
    </section>
  );
}

function Page({ active, preInert = false }: { active: boolean; preInert?: boolean }) {
  return (
    <div>
      <header>
        <button type="button">header button</button>
      </header>
      <main>
        <p data-testid="sibling">step indicator</p>
        <Layer active={active} />
      </main>
      <aside data-testid="pre-inert" inert={preInert}>
        aside
      </aside>
      <input type="file" data-testid="file" />
      <dialog data-testid="dialog">settings</dialog>
    </div>
  );
}

describe('useModalLayer', () => {
  it('makes everything outside the layer inert, locks scrolling and focuses the layer', () => {
    render(<Page active />);
    const layer = screen.getByLabelText('layer');
    expect(screen.getByRole('banner', { hidden: true })).toHaveAttribute('inert');
    expect(screen.getByTestId('sibling')).toHaveAttribute('inert');
    expect(layer).not.toHaveAttribute('inert');
    expect(layer.closest('main')).not.toHaveAttribute('inert');
    // Kept usable: the settings dialog and the file input the scanner's Upload opens.
    expect(screen.getByTestId('dialog')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('file')).not.toHaveAttribute('inert');
    expect(document.documentElement).toHaveClass(SCROLL_LOCK_CLASS);
    expect(document.activeElement).toBe(layer);
  });

  it('restores only what it changed when deactivated or unmounted', () => {
    const { rerender, unmount } = render(<Page active preInert />);
    rerender(<Page active={false} preInert />);
    expect(screen.getByRole('banner')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('sibling')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('pre-inert')).toHaveAttribute('inert'); // was inert before: left alone
    expect(document.documentElement).not.toHaveClass(SCROLL_LOCK_CLASS);

    rerender(<Page active preInert />);
    expect(document.documentElement).toHaveClass(SCROLL_LOCK_CLASS);
    unmount();
    expect(document.documentElement).not.toHaveClass(SCROLL_LOCK_CLASS);
  });

  it('does nothing while inactive (embedded scanner on larger screens)', () => {
    render(<Page active={false} />);
    expect(screen.getByRole('banner')).not.toHaveAttribute('inert');
    expect(document.documentElement).not.toHaveClass(SCROLL_LOCK_CLASS);
    expect(document.activeElement).toBe(document.body);
  });
});

function Steps({ initial }: { initial: 'a' | 'b' }) {
  const [step, setStep] = useState(initial);
  useStepFocus(step);
  return (
    <div>
      <input aria-label="elsewhere" />
      {step === 'a' ? (
        <button type="button" onClick={() => setStep('b')}>
          go to b
        </button>
      ) : (
        <button type="button" data-step-focus onClick={() => setStep('a')}>
          b main action
        </button>
      )}
      <button type="button" onClick={() => setStep(step === 'a' ? 'b' : 'a')}>
        toggle
      </button>
    </div>
  );
}

describe('useStepFocus', () => {
  it('moves lost focus to the next step’s marked control', () => {
    render(<Steps initial="a" />);
    const go = screen.getByRole('button', { name: 'go to b' });
    go.focus();
    act(() => go.click()); // the focused button unmounts → focus would drop to <body>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'b main action' }));
  });

  it('never takes focus from where the user put it', () => {
    render(<Steps initial="a" />);
    const toggle = screen.getByRole('button', { name: 'toggle' });
    toggle.focus();
    act(() => toggle.click()); // toggle stays mounted and focused
    expect(document.activeElement).toBe(toggle);
  });

  it('leaves a fresh page alone on first render', () => {
    render(<Steps initial="b" />);
    expect(document.activeElement).toBe(document.body);
  });
});
