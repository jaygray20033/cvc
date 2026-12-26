import {
  CN_INDUSTRIAL_CLUSTERS,
  type CnMacroRegion,
  type CnSourcingChannel,
  getProvincesForCnTeam,
} from '@cvc/shared';

export const channelSites: Partial<Record<CnSourcingChannel, string>> = {
  '1688': 'https://www.1688.com/',
  ALIBABA: 'https://www.alibaba.com/',
  OTHER_B2B: 'https://www.made-in-china.com/',
};

function fold(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .trim()
    .replace(/\s+/g, ' ');
}

// A single industrial belt may span several provinces. provinceCode is only its primary location.
const clusters = CN_INDUSTRIAL_CLUSTERS.map((c) => ({
  entry: c,
  provinces: c.provinceZh.split(' / '),
  text: fold(
    [
      c.cityZh,
      c.cityVi,
      c.clusterZh,
      c.clusterVi,
      c.specialtyZh,
      c.specialtyVi,
      c.wholesaleMarketOrZoneZh,
      ...c.sampleKeywordsZh,
    ].join(' '),
  ),
}));

export function searchAreas(
  team: string | null,
  region: CnMacroRegion | 'ALL',
  query: string,
  priorityOnly: boolean,
) {
  const needle = fold(query);
  return getProvincesForCnTeam(team, region).flatMap((prov) => {
    const priority = !!team && prov.teamCodes.some((code) => code === team);
    if (priorityOnly && !priority) return [];
    const area = fold(
      [
        prov.nameVi,
        prov.nameEn,
        prov.nameZh,
        prov.keyCitiesVi,
        prov.keyCitiesZh,
        prov.focusProductsVi,
        prov.focusProductsZh,
      ].join(' '),
    );
    const local = clusters.filter(
      ({ entry, provinces }) =>
        (entry.provinceCode === prov.code || provinces.includes(prov.nameZh)) &&
        (!priorityOnly || entry.teamCodes.some((code) => code === team)),
    );
    // Keep a multi-word place name together so "co tran" cannot match two unrelated words.
    const match = needle ? local.find((c) => c.text.includes(needle))?.entry : undefined;
    if (!area.includes(needle) && !match) return [];
    const cluster =
      match ??
      local.find((c) => c.entry.teamCodes.some((code) => code === team))?.entry ??
      local[0]?.entry;
    const keyword =
      cluster?.sampleKeywordsZh.find((kw) => fold(kw).includes(needle)) ??
      cluster?.sampleKeywordsZh[0] ??
      prov.nameZh + ' ' + prov.focusProductsZh.split('、')[0];
    return [{ prov, priority, keyword, cluster: match }];
  });
}
