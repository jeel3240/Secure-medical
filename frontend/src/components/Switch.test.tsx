/**
 * The on/off switch (B57): a `role="switch"` named for its row, its state in
 * `aria-checked`, the word beside it for the eye; a click asks the caller and
 * flips nothing itself; disabled, a click does nothing.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Switch } from './Switch';

describe('Switch', () => {
  it('is a switch named for its row, its state to a screen reader, "On" or "Off" beside it', () => {
    render(<Switch checked label="Texts" onClick={() => undefined} />);
    const toggle = screen.getByRole('switch', { name: 'Texts' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.textContent).toBe('On');
  });

  it('off, and its word given by the caller when it says more', () => {
    render(<Switch checked={false} label="Calls" text="Off" onClick={() => undefined} />);
    const toggle = screen.getByRole('switch', { name: 'Calls' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(toggle.textContent).toBe('Off');
  });

  it('a click asks the caller, and flips nothing itself', () => {
    const onClick = vi.fn();
    render(<Switch checked={false} label="Seri" onClick={onClick} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Seri' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('switch', { name: 'Seri' }).getAttribute('aria-checked')).toBe('false');
  });

  it('disabled: a click does nothing', () => {
    const onClick = vi.fn();
    render(<Switch checked={false} label="Seri" disabled title="It cannot be switched on now" onClick={onClick} />);
    const toggle = screen.getByRole('switch', { name: 'Seri' }) as HTMLButtonElement;
    fireEvent.click(toggle);
    expect([toggle.disabled, onClick.mock.calls.length, toggle.title]).toEqual([true, 0, 'It cannot be switched on now']);
  });
});
