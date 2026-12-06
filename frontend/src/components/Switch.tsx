/**
 * An on/off switch - the header's "Taking calls" (`layout/TakingCalls.tsx`) on a
 * light surface: a track and a thumb, green when on, its word beside it, "On" or
 * "Off". Admin > Configuration's Texts, Calls and Seri cards (B57, Jeel
 * 2026-12-06: "UI should like toggle on off").
 *
 * A `role="switch"` button: its name is `label` - the card's row, "Texts" - and
 * its state `aria-checked`; the word is for the eye. It never flips itself: a
 * click asks (`onClick`), and the caller shows the new state once the server has
 * it - a switch that showed "on" before it was saved could leave someone thinking
 * leads are texted when they are not. `disabled` where it cannot be switched the
 * way it would go; the card says why.
 */
export function Switch({
  checked,
  label,
  text,
  disabled = false,
  title,
  onClick,
}: {
  checked: boolean;
  /** Its accessible name - the row it switches. */
  label: string;
  /** The word beside it - "On" or "Off" by default. */
  text?: string;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className="switch__text" aria-hidden="true">
        {text ?? (checked ? 'On' : 'Off')}
      </span>
    </button>
  );
}
