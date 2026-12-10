/**
 * The theme layer (design D5): the favicon and the six Tailwind 4 brand properties, painted inline
 * on the document root and restored by a reset.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BRAND_CSS_PROPERTIES,
  applyBrandTheme,
  brandForeground,
  contrastRatio,
  resetBrandTheme,
} from './brand-theme';
import type { PublicBrandingDto } from './public-branding';

function brand(fields: Partial<PublicBrandingDto>): PublicBrandingDto {
  return {
    displayName: null,
    logoUrl: null,
    faviconUrl: null,
    primaryColor: null,
    secondaryColor: null,
    accentColor: null,
    locale: null,
    timezone: null,
    ...fields,
  };
}

function icon(): HTMLLinkElement {
  const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) throw new Error('no favicon link');
  return link;
}

const rootStyle = () => document.documentElement.style;

beforeEach(() => {
  document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />';
});

afterEach(() => {
  resetBrandTheme();
  document.head.innerHTML = '';
});

describe('applyBrandTheme', () => {
  it('applyBrandTheme_ShouldSetTheFaviconAndDropItsType_WhenTheBrandHasOne', () => {
    applyBrandTheme(brand({ faviconUrl: 'https://cdn.example/acme.ico' }));

    expect(icon().getAttribute('href')).toBe('https://cdn.example/acme.ico');
    expect(icon().hasAttribute('type')).toBe(false);
  });

  it('applyBrandTheme_ShouldSetTheSixBrandProperties_WhenTheBrandHasAPrimaryColour', () => {
    applyBrandTheme(brand({ primaryColor: '#336699' }));

    expect(rootStyle().getPropertyValue('--color-brand')).toBe('#336699');
    expect(rootStyle().getPropertyValue('--color-brand-light')).toBe(
      'color-mix(in oklab, #336699 80%, white)',
    );
    expect(rootStyle().getPropertyValue('--color-brand-dark')).toBe(
      'color-mix(in oklab, #336699 80%, black)',
    );
    expect(rootStyle().getPropertyValue('--color-rail-active-border')).toBe('#336699');
    expect(rootStyle().getPropertyValue('--color-brand-foreground')).toBe('#ffffff');
    expect(rootStyle().getPropertyValue('--color-brand-hover')).toBe(
      'color-mix(in oklab, #336699 80%, black)',
    );
  });

  it('applyBrandTheme_ShouldLightenTheHover_WhenTheForegroundIsDark', () => {
    applyBrandTheme(brand({ primaryColor: '#0d9488' }));

    expect(rootStyle().getPropertyValue('--color-brand-foreground')).toBe('#0f172a');
    expect(rootStyle().getPropertyValue('--color-brand-hover')).toBe(
      'color-mix(in oklab, #0d9488 80%, white)',
    );
  });

  it('applyBrandTheme_ShouldLeaveTheDefaults_WhenTheBrandSetsNeitherFaviconNorColour', () => {
    applyBrandTheme(brand({ displayName: 'Acme' }));

    expect(icon().getAttribute('href')).toBe('/favicon.svg');
    expect(icon().getAttribute('type')).toBe('image/svg+xml');
    for (const property of BRAND_CSS_PROPERTIES) {
      expect(rootStyle().getPropertyValue(property)).toBe('');
    }
  });

  it('applyBrandTheme_ShouldRestoreTheDefaultFavicon_WhenANewBrandHasNone', () => {
    applyBrandTheme(brand({ faviconUrl: '/acme.svg', primaryColor: '#336699' }));
    applyBrandTheme(brand({ displayName: 'Globex' }));

    expect(icon().getAttribute('href')).toBe('/favicon.svg');
    expect(icon().getAttribute('type')).toBe('image/svg+xml');
    expect(rootStyle().getPropertyValue('--color-brand')).toBe('');
  });
});

const indexCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8');

/** A token's literal value in the `@theme` block of `index.css`. */
function themeToken(name: string): string {
  const match = new RegExp(`^\\s*${name}:\\s*(#[0-9a-fA-F]{3,8});`, 'm').exec(indexCss);
  if (!match?.[1]) throw new Error(`${name} not found in index.css`);
  return match[1];
}

describe('default brand tokens (Web #637)', () => {
  it('defaultBrand_ShouldUseTheForegroundBrandForegroundPicks_WhenNoTenantBrandIsApplied', () => {
    expect(themeToken('--color-brand-foreground')).toBe(
      brandForeground(themeToken('--color-brand')),
    );
  });

  it('defaultBrand_ShouldMeetAAContrast_WhenTextSitsOnTheBrandFill', () => {
    expect(
      contrastRatio(themeToken('--color-brand-foreground'), themeToken('--color-brand')),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('defaultBrand_ShouldMeetAAContrast_WhenTheBrandFillIsHovered', () => {
    expect(
      contrastRatio(themeToken('--color-brand-foreground'), themeToken('--color-brand-hover')),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe('contrastRatio', () => {
  it('contrastRatio_ShouldBe21_WhenTheColoursAreBlackAndWhite', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  it('contrastRatio_ShouldMatchTheWcagFigure_WhenWhiteSitsOnTheDefaultTeal', () => {
    expect(contrastRatio('#ffffff', '#0d9488')).toBeCloseTo(3.74, 2);
  });
});

describe('brandForeground', () => {
  it('brandForeground_ShouldPickWhite_WhenThePrimaryIsBlack', () => {
    expect(brandForeground('#000000')).toBe('#ffffff');
  });

  it('brandForeground_ShouldPickSlate_WhenThePrimaryIsWhite', () => {
    expect(brandForeground('#ffffff')).toBe('#0f172a');
  });

  it('brandForeground_ShouldReadShortAndAlphaForms_WhenGivenThem', () => {
    expect(brandForeground('#fff')).toBe('#0f172a');
    expect(brandForeground('#000f')).toBe('#ffffff');
    expect(brandForeground('#FFFFFF80')).toBe('#0f172a');
  });
});

describe('resetBrandTheme', () => {
  it('resetBrandTheme_ShouldRestoreTheOriginalFaviconAndRemoveTheSixProperties_WhenABrandWasApplied', () => {
    applyBrandTheme(brand({ faviconUrl: '/acme.svg', primaryColor: '#ffffff' }));
    expect(rootStyle().getPropertyValue('--color-brand-foreground')).toBe('#0f172a');

    resetBrandTheme();

    expect(icon().getAttribute('href')).toBe('/favicon.svg');
    expect(icon().getAttribute('type')).toBe('image/svg+xml');
    expect(BRAND_CSS_PROPERTIES).toHaveLength(6);
    for (const property of BRAND_CSS_PROPERTIES) {
      expect(rootStyle().getPropertyValue(property)).toBe('');
    }
  });

  it('resetBrandTheme_ShouldRestoreAMissingType_WhenTheOriginalIconHadNone', () => {
    document.head.innerHTML = '<link rel="icon" href="/favicon.ico" />';

    applyBrandTheme(brand({ faviconUrl: '/acme.svg' }));
    resetBrandTheme();

    expect(icon().getAttribute('href')).toBe('/favicon.ico');
    expect(icon().hasAttribute('type')).toBe(false);
  });

  it('resetBrandTheme_ShouldDoNothing_WhenNoBrandWasApplied', () => {
    resetBrandTheme();

    expect(icon().getAttribute('href')).toBe('/favicon.svg');
    expect(icon().getAttribute('type')).toBe('image/svg+xml');
  });
});
