// The field primitives: one labelled control per form need, each with a hint, an error tied by
// aria-describedby, and the class names app.css keys on. None of them renders browser chrome: the
// dropdown is a designed listbox, and the checkbox and radio marks are drawn by the stylesheet.

import {
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";

type Common = { label: string; hint?: string; error?: string };

type Choice = { value: string; label: string };

/** Ties every visible hint and error to the control that owns it: one id list, hint first. */
function describedBy(id: string, hint?: string, error?: string) {
  return [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
}

function Notes({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  return (
    <>
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function TextField({ label, hint, error, className, ...input }: Common & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={["field-control", className].filter(Boolean).join(" ")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        {...input}
      />
      <Notes id={id} hint={hint} error={error} />
    </div>
  );
}

export function TextArea({ label, hint, error, className, ...input }: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className={["field-control", className].filter(Boolean).join(" ")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        {...input}
      />
      <Notes id={id} hint={hint} error={error} />
    </div>
  );
}

/**
 * A dropdown the product owns: the trigger is a button, the menu is a listbox rendered in the page.
 * Focus stays on the trigger and the active option is marked with data-active, so the keyboard path
 * (Enter, Space, arrows, Home, End, Escape) never depends on the browser's own menu.
 */
export function ChoiceField({
  label,
  hint,
  error,
  value,
  onValueChange,
  options,
  placeholder,
}: Common & {
  value: string;
  onValueChange: (v: string) => void;
  options: Choice[];
  placeholder?: string;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const listId = `${id}-list`;
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const fieldRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const shown = selected ? selected.label : placeholder ?? "";
  const hasOptions = options.length > 0;

  // A closed menu must close when the pointer lands anywhere else, including on another field.
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!fieldRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    return () => document.removeEventListener("pointerdown", closeOnOutside);
  }, [isOpen]);

  // Keyboard movement in a list longer than the visible box must keep the active option in view.
  useEffect(() => {
    if (!isOpen) return;
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [isOpen, activeIndex]);

  const open = () => {
    if (!hasOptions) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setIsOpen(true);
  };

  const close = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onValueChange(option.value);
    setActiveIndex(index);
    close();
  };

  const moveActive = (step: number) => setActiveIndex((index) => (index + step + options.length) % options.length);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case "Enter":
      case " ":
        event.preventDefault();
        if (isOpen) choose(activeIndex);
        else open();
        break;
      case "ArrowDown":
        event.preventDefault();
        if (!isOpen) open();
        else moveActive(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!isOpen) {
          open();
          setActiveIndex(selectedIndex >= 0 ? selectedIndex : options.length - 1);
        } else moveActive(-1);
        break;
      case "Home":
        if (!isOpen) break;
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        if (!isOpen) break;
        event.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Escape":
        if (!isOpen) break;
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        if (isOpen) setIsOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div className="field field-choice" ref={fieldRef}>
      <label id={labelId}>{label}</label>
      <button
        type="button"
        ref={triggerRef}
        className="field-control choice-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${valueId}`}
        aria-describedby={describedBy(id, hint, error)}
        aria-invalid={error ? true : undefined}
        aria-activedescendant={isOpen && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
        onClick={() => (isOpen ? close() : open())}
        onKeyDown={onKeyDown}
      >
        <span id={valueId} className={selected ? "choice-value" : "choice-value choice-value-empty"}>
          {shown}
        </span>
      </button>
      <ul className="choice-list" role="listbox" id={listId} aria-labelledby={labelId} hidden={!isOpen} ref={listRef}>
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${id}-option-${index}`}
            role="option"
            aria-selected={option.value === value}
            className="choice-option"
            data-active={isOpen && index === activeIndex ? "true" : undefined}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(index)}
          >
            {option.label}
          </li>
        ))}
      </ul>
      <Notes id={id} hint={hint} error={error} />
    </div>
  );
}

export function CheckboxField({ label, hint, ...input }: Omit<Common, "error"> & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const id = useId();
  return (
    <div className="field field-check">
      <input id={id} type="checkbox" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      <label htmlFor={id}>{label}</label>
      <Notes id={id} hint={hint} />
    </div>
  );
}
