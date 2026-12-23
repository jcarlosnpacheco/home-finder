import type { PropertyListing } from "../types.js";
import { parseRedfinCsv } from "./parser.js";

const CSV_HEADER =
  "SALE TYPE,SOLD DATE,PROPERTY TYPE,ADDRESS,CITY,STATE OR PROVINCE,ZIP OR POSTAL CODE,PRICE,BEDS,BATHS,LOCATION,SQUARE FEET,LOT SIZE,YEAR BUILT,DAYS ON MARKET,$/SQUARE FEET,HOA/MONTH,STATUS,NEXT OPEN HOUSE START TIME,NEXT OPEN HOUSE END TIME,URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING),SOURCE,MLS#,FAVORITE,INTERESTED,LATITUDE,LONGITUDE";

const MOCK_CSV_BY_REGION: Record<string, string> = {
  "clermont-minneola": [
    CSV_HEADER,
    "MLS Listing,,Single Family Residential,1245 Citrus Ridge Dr,Clermont,FL,34711,389000,4,2.5,Citrus Ridge,2080,7405,2018,4,187,65,Active,,,/FL/Clermont/1245-Citrus-Ridge-Dr-34711/home/10100101,Stellar MLS,O6241101,N,N,28.5661,-81.7682",
    "MLS Listing,,Single Family Residential,418 Lake Minneola Way,Minneola,FL,34715,445000,4,3,Hills of Minneola,2350,8276,2023,2,189,165,Active,,,/FL/Minneola/418-Lake-Minneola-Way-34715/home/10100102,Stellar MLS,O6241102,N,N,28.5844,-81.7441",
    "MLS Listing,,Single Family Residential,892 Highland Pines Ln,Clermont,FL,34711,315000,3,2,Clermont Pines,1580,6534,2008,11,199,290,Active,,,/FL/Clermont/892-Highland-Pines-Ln-34711/home/10100103,Stellar MLS,O6241103,N,N,28.5519,-81.7518",
    "MLS Listing,,Townhouse,310 Cypress Cove Ter,Clermont,FL,34711,329000,3,2.5,Cypress Cove,1610,2178,2020,7,204,215,Active,,,/FL/Clermont/310-Cypress-Cove-Ter-34711/home/10100104,Stellar MLS,O6241104,N,N,28.5592,-81.7590",
  ].join("\n"),

  ocoee: [
    CSV_HEADER,
    "MLS Listing,,Single Family Residential,214 Meadowbrook Oaks Ct,Ocoee,FL,34761,365000,3,2,Meadowbrook,1790,7840,2008,6,204,0,Active,,,/FL/Ocoee/214-Meadowbrook-Oaks-Ct-34761/home/10200201,Stellar MLS,O6242201,N,N,28.5742,-81.5425",
    "MLS Listing,,Single Family Residential,1508 Westyn Bay Blvd,Ocoee,FL,34761,468000,4,3,Westyn Bay,2480,8712,2018,9,189,165,Active,,,/FL/Ocoee/1508-Westyn-Bay-Blvd-34761/home/10200202,Stellar MLS,O6242202,N,N,28.5981,-81.5311",
    "MLS Listing,,Single Family Residential,773 Silver Glen Ave,Ocoee,FL,34761,342000,3,2,Ocoee Historic,1620,7100,1998,14,211,0,Active,,,/FL/Ocoee/773-Silver-Glen-Ave-34761/home/10200203,Stellar MLS,O6242203,N,N,28.5673,-81.5512",
    "MLS Listing,,Condo/Co-op,905 Starke Lake Cir #204,Ocoee,FL,34761,275000,2,2,Starke Lake,1240,,2012,18,222,380,Active,,,/FL/Ocoee/905-Starke-Lake-Cir-34761/home/10200204,Stellar MLS,O6242204,N,N,28.5705,-81.5356",
  ].join("\n"),

  "apopka-north": [
    CSV_HEADER,
    "MLS Listing,,Single Family Residential,3412 Wekiva Springs Trl,Apopka,FL,32712,412000,4,2.5,Rock Springs Ridge,2190,9147,2018,3,188,65,Active,,,/FL/Apopka/3412-Wekiva-Springs-Trl-32712/home/10300301,Stellar MLS,O6243301,N,N,28.7124,-81.5184",
    "MLS Listing,,Single Family Residential,619 Kelly Park Hills Dr,Apopka,FL,32712,334000,3,2,Kelly Park Hills,1640,6970,2008,8,204,290,Active,,,/FL/Apopka/619-Kelly-Park-Hills-Dr-32712/home/10300302,Stellar MLS,O6243302,N,N,28.7310,-81.5390",
    "MLS Listing,,Single Family Residential,1890 Errol Woods Ct,Apopka,FL,32712,480000,5,3,Errol Estate,2690,10454,2023,5,178,165,Active,,,/FL/Apopka/1890-Errol-Woods-Ct-32712/home/10300303,Stellar MLS,O6243303,N,N,28.6982,-81.5471",
    "MLS Listing,,Townhouse,442 Sweetwater Oaks Ln,Apopka,FL,32712,319000,3,2.5,Sweetwater,1560,2400,2019,12,204,210,Active,,,/FL/Apopka/442-Sweetwater-Oaks-Ln-32712/home/10300304,Stellar MLS,O6243304,N,N,28.6895,-81.5012",
  ].join("\n"),

  "casselberry-ws": [
    CSV_HEADER,
    "MLS Listing,,Single Family Residential,512 Tuskawilla Bend Rd,Winter Springs,FL,32708,398000,3,2,Tuskawilla,1920,8276,2008,4,207,65,Active,,,/FL/Winter-Springs/512-Tuskawilla-Bend-Rd-32708/home/10400401,Stellar MLS,O6244401,N,N,28.6894,-81.2698",
    "MLS Listing,,Single Family Residential,118 Oak Shadow Way,Casselberry,FL,32707,355000,3,2,Casselberry Park,1690,7405,1998,10,210,0,Active,,,/FL/Casselberry/118-Oak-Shadow-Way-32707/home/10400402,Stellar MLS,O6244402,N,N,28.6651,-81.3189",
    "MLS Listing,,Single Family Residential,824 Jesup Reserve Blvd,Winter Springs,FL,32708,459000,4,3,Jesup Reserve,2380,7840,2023,1,193,165,Active,,,/FL/Winter-Springs/824-Jesup-Reserve-Blvd-32708/home/10400403,Stellar MLS,O6244403,N,N,28.7021,-81.2815",
    "MLS Listing,,Condo/Co-op,230 Red Bug Lake Rd #108,Casselberry,FL,32707,249000,2,2,Lakeview Condos,1120,,1995,21,222,340,Active,,,/FL/Casselberry/230-Red-Bug-Lake-Rd-32707/home/10400404,Stellar MLS,O6244404,N,N,28.6590,-81.3111",
  ].join("\n"),
};

export function getMockCsvForRegion(regionId: string): string {
  return MOCK_CSV_BY_REGION[regionId] ?? CSV_HEADER;
}

export function getMockListingsForRegion(regionId: string): PropertyListing[] {
  const csv = MOCK_CSV_BY_REGION[regionId];
  if (!csv) {
    return [];
  }
  return parseRedfinCsv(csv, regionId);
}

export function getMockGisJsonForRegion(regionId: string): string {
  const listings = getMockListingsForRegion(regionId);
  const homes = listings.map((item) => ({
    propertyId: item.redfinId ? Number(item.redfinId) : undefined,
    mlsId: item.mlsId ? { value: item.mlsId } : undefined,
    streetLine: { value: item.address },
    city: item.city,
    state: item.state,
    zip: item.zip,
    price: { value: item.price },
    beds: item.beds,
    baths: item.baths,
    sqFt: item.sqft !== null ? { value: item.sqft } : undefined,
    yearBuilt: item.yearBuilt !== null ? { value: item.yearBuilt } : undefined,
    hoa: { value: item.hoaMonthly },
    url: item.redfinUrl.replace(/^https:\/\/www\.redfin\.com/, ""),
    propertyType: 6,
    mlsStatus: item.status,
    dom: item.daysOnMarket !== null ? { value: item.daysOnMarket } : undefined,
    latLong:
      item.latitude !== null && item.longitude !== null
        ? { value: { latitude: item.latitude, longitude: item.longitude } }
        : undefined,
  }));

  return `{}&&${JSON.stringify({ payload: { homes } })}`;
}
