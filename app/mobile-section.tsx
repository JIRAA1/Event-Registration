import { ChevronDown, type LucideIcon } from 'lucide-react';

type Section<K extends string> = readonly [K, string, LucideIcon];

// Native picker keeps long navigation lists usable with a keyboard or a phone's system menu.
export function MobileSection<K extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly Section<K>[];
  value: K;
  onChange: (key: K) => void;
}) {
  const Icon = (items.find(([key]) => key === value) ?? items[0])[2];
  return (
    <label className="ep-section-select">
      <Icon size={20} aria-hidden />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => {
          const next = items.find(([key]) => key === event.target.value);
          if (next) onChange(next[0]);
        }}
      >
        {items.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={18} aria-hidden />
    </label>
  );
}
