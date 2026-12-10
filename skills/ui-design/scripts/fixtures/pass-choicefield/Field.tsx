/* pass-choicefield: the frozen ChoiceField DOM from the controls contract - a role=combobox
   button over a role=listbox of role=option rows, all styled from the tokens - plus the one
   native picker the platform is allowed to own, a date input inside the styled field. */

type Option = { value: string; label: string };

export function ChoiceField({ id, label, value, options }: { id: string; label: string; value: string; options: Option[] }) {
  return (
    <div className="field">
      <label id={`${id}-label`}>{label}</label>
      <button
        type="button"
        className="field-control choice-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded="false"
        aria-controls={`${id}-list`}
        aria-labelledby={`${id}-label ${id}-value`}
      >
        <span id={`${id}-value`} className="choice-value">{value}</span>
      </button>
      <ul className="choice-list" role="listbox" id={`${id}-list`} aria-labelledby={`${id}-label`} hidden>
        {options.map((o) => (
          <li key={o.value} role="option" aria-selected={o.value === value} className="choice-option">
            {o.label}
          </li>
        ))}
      </ul>
      <p className="field-hint">The chosen status is saved with the invoice.</p>
    </div>
  );
}

export function DueDateField({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="date" className="field-control" value={value} readOnly />
      <p className="field-hint">The calendar is the platform's; the field around it is ours.</p>
    </div>
  );
}
