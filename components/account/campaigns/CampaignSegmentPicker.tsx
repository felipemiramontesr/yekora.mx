'use client';

/**
 * The picker of the CRM segment a campaign goes to (FC 088): one short list of the four segments,
 * beside the tag of the audience and its «Calcular audiencia». It is a choice, not a field to fill
 * in, so it carries no hint or example of its own; that is why this file is in the allowlist of the
 * guided-field gate (`scripts/lib/guidedFields.ts`), as the tag picker of the CRM is.
 *
 * @module
 */
import { useId } from 'react';
import { CRM_SEGMENTS } from '@/lib/account/crmTypes';
import { FIELD } from '../usersShared';

/** One of the four segments of the CRM. */
type CrmSegment = (typeof CRM_SEGMENTS)[number];

/**
 * A list of segments to choose from.
 *
 * @param label - What the choice is for.
 * @param none - The first option, which chooses no segment («Todos los segmentos»).
 * @param names - The name of each segment.
 * @param value - The chosen segment, or empty for none.
 * @param onChange - Receives the new choice.
 */
export function CampaignSegmentPicker({
  label,
  none,
  names,
  value,
  onChange,
}: Readonly<{
  label: string;
  none: string;
  names: Readonly<Record<CrmSegment, string>>;
  value: CrmSegment | '';
  onChange: (value: CrmSegment | '') => void;
}>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as CrmSegment | '')}
        className={FIELD}
      >
        <option value="">{none}</option>
        {CRM_SEGMENTS.map((segment) => (
          <option key={segment} value={segment}>
            {names[segment]}
          </option>
        ))}
      </select>
    </div>
  );
}
