import type { LayerRecord, PlaceRecord, RouteRecord } from '../types';

export interface KmlExportInput {
  layers: LayerRecord[];
  places: PlaceRecord[];
  routes?: RouteRecord[];
  baseUrl?: string;
  includeDemo?: boolean;
  layerId?: string;
  placeId?: string;
  documentName?: string;
  documentDescription?: string;
}

/**
 * Escapes XML special characters so KML output is strictly valid XML 1.0 / KML 2.2.
 */
function escapeXml(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Sanitizes text intended for CDATA sections so `]]>` cannot prematurely close the CDATA block.
 */
function safeCdata(html: string): string {
  return `<![CDATA[${html.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;
}

/**
 * Converts a standard CSS hex color (#RRGGBB) into KML's aabbggrr color format.
 */
export function hexToKmlColor(hex: string | null | undefined, alphaHex = 'ff'): string {
  const cleaned = (hex || '#254B36').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `${alphaHex}364b25`;
  }
  const r = cleaned.slice(0, 2);
  const g = cleaned.slice(2, 4);
  const b = cleaned.slice(4, 6);
  return `${alphaHex}${b}${g}${r}`.toLowerCase();
}

function buildPlaceDescriptionHtml(
  place: PlaceRecord,
  layer: LayerRecord | undefined,
  baseUrl: string
): string {
  const lines: string[] = [];

  if (layer) {
    lines.push(`<p><strong>لایه موضوعی:</strong> ${escapeXml(layer.nameFa)}${layer.nameEn ? ` (${escapeXml(layer.nameEn)})` : ''}</p>`);
  }
  if (place.category) {
    lines.push(`<p><strong>دسته‌بندی:</strong> ${escapeXml(place.category)}</p>`);
  }
  if (place.shortIntroFa) {
    lines.push(`<p>${escapeXml(place.shortIntroFa)}</p>`);
  }
  if (place.fullDescriptionFa && place.fullDescriptionFa !== place.shortIntroFa) {
    lines.push(`<p>${escapeXml(place.fullDescriptionFa).replace(/\n/g, '<br/>')}</p>`);
  }
  if (place.historicalInfoFa) {
    lines.push(`<p><strong>پیشینه تاریخی:</strong> ${escapeXml(place.historicalInfoFa)}</p>`);
  }
  if (place.currentStatusFa) {
    lines.push(`<p><strong>وضعیت کنونی:</strong> ${escapeXml(place.currentStatusFa)}</p>`);
  }
  if (place.contributorApproved && place.contributorName) {
    lines.push(`<p><strong>مشارکت‌کننده:</strong> ${escapeXml(place.contributorName)}</p>`);
  }
  if (place.sourceReference) {
    lines.push(`<p><strong>منبع:</strong> ${escapeXml(place.sourceReference)}</p>`);
  }
  if (baseUrl) {
    const placeUrl = `${baseUrl.replace(/\/$/, '')}/place/${encodeURIComponent(place.slug)}`;
    lines.push(`<p><a href="${escapeXml(placeUrl)}">مشاهده پرونده کامل در مردمنگار برزک</a></p>`);
  }

  return lines.join('\n');
}

function renderPlacemarkXml(
  place: PlaceRecord,
  layer: LayerRecord | undefined,
  styleId: string,
  baseUrl: string
): string {
  const displayName = place.nameEn ? `${place.nameFa} | ${place.nameEn}` : place.nameFa;
  const descriptionHtml = buildPlaceDescriptionHtml(place, layer, baseUrl);
  const lng = Number(place.longitude);
  const lat = Number(place.latitude);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return '';
  }

  return `      <Placemark>
        <name>${escapeXml(displayName)}</name>
        <description>${safeCdata(descriptionHtml)}</description>
        <styleUrl>#${escapeXml(styleId)}</styleUrl>
        <ExtendedData>
          <Data name="category"><value>${escapeXml(place.category)}</value></Data>
          <Data name="layer_fa"><value>${escapeXml(layer?.nameFa || place.category)}</value></Data>
          <Data name="verification_status"><value>${escapeXml(place.verificationStatus)}</value></Data>
          <Data name="documentation_date"><value>${escapeXml(place.documentationDate || '')}</value></Data>
          <Data name="source_reference"><value>${escapeXml(place.sourceReference || '')}</value></Data>
          <Data name="contributor"><value>${escapeXml(place.contributorApproved ? place.contributorName || '' : '')}</value></Data>
          <Data name="slug"><value>${escapeXml(place.slug)}</value></Data>
        </ExtendedData>
        <Point>
          <coordinates>${lng.toFixed(6)},${lat.toFixed(6)},0</coordinates>
        </Point>
      </Placemark>`;
}

/**
 * Generates a Google My Maps & Google Earth compatible KML 2.2 XML string
 * containing approved/published locations grouped into thematic Layer folders
 * plus optional storytelling walking routes.
 */
export function generateBarzokKml(input: KmlExportInput): string {
  const {
    layers,
    places,
    routes = [],
    baseUrl = '',
    includeDemo = true,
    layerId,
    placeId,
    documentName = 'مردمنگار برزک | Barzok People Map',
    documentDescription = 'نقشه زنده حافظه، فرهنگ، میراث و زندگی مردم برزک (کاشان) — خروجی استاندارد برای Google My Maps و Google Earth',
  } = input;

  // Filter published / approved places
  let exportPlaces = places.filter((p) => p.publicationStatus === 'published');
  if (!includeDemo) {
    exportPlaces = exportPlaces.filter((p) => !p.isDemo && p.verificationStatus !== 'demo');
  }
  if (layerId) {
    exportPlaces = exportPlaces.filter((p) => p.layerId === layerId);
  }
  if (placeId) {
    exportPlaces = exportPlaces.filter((p) => p.id === placeId);
  }

  const layerById: Record<string, LayerRecord> = {};
  for (const l of layers) {
    layerById[l.id] = l;
  }

  // Generate KML Styles for each thematic layer and a default fallback style
  const stylesXml: string[] = [
    `    <Style id="layer-style-default">
      <IconStyle>
        <color>${hexToKmlColor('#254B36')}</color>
        <scale>1.1</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/paddle/grn-blank.png</href>
        </Icon>
      </IconStyle>
      <LabelStyle>
        <scale>0.9</scale>
      </LabelStyle>
    </Style>`,
  ];

  for (const l of layers) {
    stylesXml.push(`    <Style id="layer-style-${escapeXml(l.id)}">
      <IconStyle>
        <color>${hexToKmlColor(l.color)}</color>
        <scale>1.15</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href>
        </Icon>
      </IconStyle>
      <LabelStyle>
        <scale>0.9</scale>
      </LabelStyle>
    </Style>`);
  }

  // Generate route line styles
  for (const rt of routes) {
    stylesXml.push(`    <Style id="route-style-${escapeXml(rt.id)}">
      <LineStyle>
        <color>${hexToKmlColor(rt.color || '#D6A83F', 'ee')}</color>
        <width>4</width>
      </LineStyle>
    </Style>`);
  }

  // Group places by layer so Google My Maps imports each thematic layer as a separate layer
  const foldersXml: string[] = [];
  const usedPlaceIds = new Set<string>();

  for (const layer of layers) {
    const layerPlaces = exportPlaces.filter((p) => p.layerId === layer.id);
    if (layerPlaces.length === 0) continue;

    const placemarks = layerPlaces
      .map((p) => {
        usedPlaceIds.add(p.id);
        return renderPlacemarkXml(p, layer, `layer-style-${layer.id}`, baseUrl);
      })
      .filter(Boolean)
      .join('\n');

    if (placemarks) {
      const folderName = layer.nameEn ? `${layer.nameFa} (${layer.nameEn})` : layer.nameFa;
      foldersXml.push(`    <Folder>
      <name>${escapeXml(folderName)}</name>
      <description>${escapeXml(layer.descriptionFa || '')}</description>
${placemarks}
    </Folder>`);
    }
  }

  // Uncategorized / orphan layer places
  const remainingPlaces = exportPlaces.filter((p) => !usedPlaceIds.has(p.id));
  if (remainingPlaces.length > 0) {
    const placemarks = remainingPlaces
      .map((p) => renderPlacemarkXml(p, undefined, 'layer-style-default', baseUrl))
      .filter(Boolean)
      .join('\n');
    if (placemarks) {
      foldersXml.push(`    <Folder>
      <name>سایر مکان‌های برزک (Other Barzok Locations)</name>
${placemarks}
    </Folder>`);
    }
  }

  // Add Storytelling Walking Routes folder if exporting full map
  if (!placeId && !layerId && routes.length > 0) {
    const allPlacesById: Record<string, PlaceRecord> = {};
    for (const p of places) {
      allPlacesById[p.id] = p;
    }

    const routePlacemarks = routes
      .filter((rt) => rt.publicationStatus === 'published' && (includeDemo || !rt.isDemo))
      .map((rt) => {
        const sortedStops = [...(rt.stops || [])].sort((a, b) => a.stopOrder - b.stopOrder);
        const coordsList = sortedStops
          .map((s) => allPlacesById[s.placeId])
          .filter(Boolean)
          .map((p) => `${Number(p.longitude).toFixed(6)},${Number(p.latitude).toFixed(6)},0`);

        if (coordsList.length < 2) return '';

        return `      <Placemark>
        <name>${escapeXml(rt.titleFa)}</name>
        <description>${safeCdata(`<p>${escapeXml(rt.descriptionFa)}</p><p><strong>مسافت:</strong> ${rt.distanceKm} کیلومتر | <strong>مدت:</strong> ${rt.durationMinutes} دقیقه</p>`)}</description>
        <styleUrl>#route-style-${escapeXml(rt.id)}</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <coordinates>${coordsList.join(' ')}</coordinates>
        </LineString>
      </Placemark>`;
      })
      .filter(Boolean)
      .join('\n');

    if (routePlacemarks) {
      foldersXml.push(`    <Folder>
      <name>مسیرهای داستانی و پیاده‌روی برزک (Walking Routes)</name>
${routePlacemarks}
    </Folder>`);
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(documentName)}</name>
    <description>${escapeXml(documentDescription)}</description>
${stylesXml.join('\n')}
${foldersXml.join('\n')}
  </Document>
</kml>
`;
}

/**
 * Generates a lightweight KML NetworkLink wrapper that points Google Earth
 * directly to the live public Barzok KML feed so updates stay synchronized automatically.
 */
export function generateBarzokNetworkLinkKml(feedUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>مردمنگار برزک — همگام‌سازی زنده (Barzok Live Sync)</name>
    <description>این فایل به صورت زنده به پایگاه داده مردمنگار برزک متصل است و مکان‌های تاییدشده جدید را به صورت خودکار در Google Earth نمایش می‌دهد.</description>
    <NetworkLink>
      <name>نقاط تاییدشده نقشه مردمنگار برزک</name>
      <refreshVisibility>0</refreshVisibility>
      <flyToView>1</flyToView>
      <Link>
        <href>${escapeXml(feedUrl)}</href>
        <refreshMode>onInterval</refreshMode>
        <refreshInterval>300</refreshInterval>
      </Link>
    </NetworkLink>
  </Document>
</kml>
`;
}

/**
 * Generates a standard GeoJSON FeatureCollection for GIS interoperability.
 */
export function generateBarzokGeoJson(input: KmlExportInput) {
  const { layers, places, includeDemo = true, layerId, placeId } = input;
  const layerById: Record<string, LayerRecord> = {};
  for (const l of layers) layerById[l.id] = l;

  let exportPlaces = places.filter((p) => p.publicationStatus === 'published');
  if (!includeDemo) {
    exportPlaces = exportPlaces.filter((p) => !p.isDemo && p.verificationStatus !== 'demo');
  }
  if (layerId) exportPlaces = exportPlaces.filter((p) => p.layerId === layerId);
  if (placeId) exportPlaces = exportPlaces.filter((p) => p.id === placeId);

  return {
    type: 'FeatureCollection',
    name: 'Barzok People Map',
    features: exportPlaces.map((p) => {
      const layer = p.layerId ? layerById[p.layerId] : undefined;
      return {
        type: 'Feature',
        id: p.id,
        geometry: {
          type: 'Point',
          coordinates: [Number(p.longitude), Number(p.latitude)],
        },
        properties: {
          slug: p.slug,
          nameFa: p.nameFa,
          nameEn: p.nameEn || null,
          category: p.category,
          layerFa: layer?.nameFa || p.category,
          layerColor: layer?.color || '#254B36',
          shortIntroFa: p.shortIntroFa,
          verificationStatus: p.verificationStatus,
          documentationDate: p.documentationDate || null,
          sourceReference: p.sourceReference || null,
          contributorName: p.contributorApproved ? p.contributorName : null,
        },
      };
    }),
  };
}
