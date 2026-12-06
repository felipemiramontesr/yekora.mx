// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JsonLd } from './JsonLd';

describe('JsonLd (FC 091 F1)', () => {
  it('writes one ld+json script whose text cannot close the tag', () => {
    const data = { '@type': 'Product', name: '</script><img src=x>' };
    const { container } = render(<JsonLd data={data} />);
    const scripts = container.querySelectorAll(
      'script[type="application/ld+json"]'
    );
    expect(scripts).toHaveLength(1);
    expect(scripts[0].innerHTML).not.toContain('<');
    expect(JSON.parse(scripts[0].innerHTML)).toEqual(data);
  });
});
