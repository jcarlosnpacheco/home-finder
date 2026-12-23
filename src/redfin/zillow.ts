function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTrailingLocationTokens(
  address: string,
  city?: string,
  state?: string,
  zip?: string
): { hasCity: boolean; hasState: boolean; hasZip: boolean } {
  const trimmed = address.trim();
  const commaIndex = trimmed.indexOf(",");
  if (commaIndex !== -1) {
    const locationSection = trimmed.slice(commaIndex + 1);
    return {
      hasCity: Boolean(
        city?.trim() &&
          new RegExp(`\\b${escapeRegex(city.trim())}\\b`, "i").test(locationSection)
      ),
      hasState: Boolean(
        state?.trim() &&
          new RegExp(`\\b${escapeRegex(state.trim())}\\b`, "i").test(locationSection)
      ),
      hasZip: Boolean(zip?.trim() && locationSection.includes(zip.trim())),
    };
  }

  const zipTrimmed = zip?.trim() ?? "";
  const stateTrimmed = state?.trim() ?? "";
  const cityTrimmed = city?.trim() ?? "";

  const hasZip = Boolean(zipTrimmed && trimmed.includes(zipTrimmed));
  const hasState = Boolean(
    stateTrimmed &&
      (hasZip
        ? new RegExp(`\\b${escapeRegex(stateTrimmed)}\\b`, "i").test(trimmed)
        : new RegExp(`\\b${escapeRegex(stateTrimmed)}$`, "i").test(trimmed))
  );
  const hasCity = Boolean(
    cityTrimmed &&
      (hasState || hasZip) &&
      new RegExp(`\\b${escapeRegex(cityTrimmed)}\\b`, "i").test(trimmed)
  );

  return { hasCity, hasState, hasZip };
}

export function buildZillowUrl(
  address: string,
  city?: string,
  state?: string,
  zip?: string
): string {
  const trimmedAddress = address.trim();
  if (!trimmedAddress) {
    return "https://www.zillow.com/homes/";
  }

  const { hasCity, hasState, hasZip } = hasTrailingLocationTokens(
    trimmedAddress,
    city,
    state,
    zip
  );

  const parts: string[] = [trimmedAddress];
  if (city?.trim() && !hasCity) {
    parts.push(city.trim());
  }
  if (state?.trim() && !hasState) {
    parts.push(state.trim());
  }
  if (zip?.trim() && !hasZip) {
    parts.push(zip.trim());
  }

  const combined = parts.join(" ");
  const slug = combined
    .replace(/#/g, "")
    .replace(/['’.]/g, "")
    .replace(/[,/\\\s]+/g, "-")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!slug) {
    return "https://www.zillow.com/homes/";
  }

  return `https://www.zillow.com/homes/${encodeURIComponent(slug)}_rb/`;
}
