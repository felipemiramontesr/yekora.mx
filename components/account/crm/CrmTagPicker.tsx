'use client';

/**
 * The picker of a tag of the CRM (FC 087): one list of the active tags, named by its label, that
 * sits beside what it changes: the filter of the directory, or the tags of the open card, next to
 * its «Asignar». It is not a field to fill in, so it carries no hint or example of its own; that is
 * why this file is in the allowlist of the guided-field gate (`scripts/lib/guidedFields.ts`).
 *
 * @module
 */
import { useId } from 'react';
import type { CrmTag } from '@/lib/account/crmTypes';
import { FIELD } from '../usersShared';

/**
 * A list of tags to choose from.
 *
 * @param label - What the choice is for.
 * @param none - The first option, which chooses no tag («Todas las etiquetas»), or null for none.
 * @param tags - The tags offered.
 * @param value - The chosen tag's value: its slug or its id, as `valueOf` reads it.
 * @param valueOf - The value of each option.
 * @param onChange - Receives the new value.
 */
export function CrmTagPicker({
  label,
  none,
  tags,
  value,
  valueOf,
  onChange,
}: Readonly<{
  label: string;
  none: string | null;
  tags: readonly CrmTag[];
  value: string;
  valueOf: (tag: CrmTag) => string;
  onChange: (value: string) => void;
}>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={FIELD}
      >
        {none !== null && <option value="">{none}</option>}
        {tags.map((tag) => (
          <option key={tag.id} value={valueOf(tag)}>
            {tag.name}
          </option>
        ))}
      </select>
    </div>
  );
}
