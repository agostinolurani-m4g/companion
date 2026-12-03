import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseCaamlBulletins, selectRegionBulletins } from "@/lib/avalanche-caaml";
import { AVALANCHE_PROVIDERS, bulletinFileSuffixes, providerForRegion } from "@/lib/avalanche-bulletin";

/**
 * Estratti ridotti (testi accorciati) di file reali di static.avalanche.report:
 * AT07 = 2026-12-03-AT-07.it.json (LWD Tirol / Euregio), SI = 2026-02-15-SI.it.json (ARSO),
 * DEBY = 2026-02-15-DE-BY.de.json (LWD Bayern), AD = 2026-02-15-AD.json (SMA, senza lingua né testi).
 */
const FX = {
 "AT07": {
  "bulletins": [
   {
    "avalancheActivity": {
     "comment": "Il manto nevoso è instabile soprattutto nelle conche, nei canaloni e dietro ai cambi di pendenza. Le valanghe possono distaccarsi già in seguito al passaggio di",
     "highlights": "Gli strati deboli presenti nella neve vecchia richiedono attenzione."
    },
    "avalancheProblems": [
     {
      "customData": {
       "ALBINA": {
        "avalancheType": "slab"
       }
      },
      "problemType": "persistent_weak_layers",
      "aspects": [
       "N",
       "NE",
       "E",
       "NW",
       "W"
      ],
      "avalancheSize": 2,
      "dangerRatingValue": "moderate",
      "elevation": {
       "lowerBound": "2600"
      },
      "frequency": "few",
      "snowpackStability": "poor",
      "validTimePeriod": "all_day"
     }
    ],
    "bulletinID": "36ec47b1-8fd2-4274-8d50-0a9db5af30b0",
    "dangerRatings": [
     {
      "mainValue": "low",
      "elevation": {
       "upperBound": "2600"
      },
      "validTimePeriod": "all_day"
     },
     {
      "mainValue": "moderate",
      "elevation": {
       "lowerBound": "2600"
      },
      "validTimePeriod": "all_day"
     }
    ],
    "lang": "it",
    "publicationTime": "2026-12-02T16:00:00+00:00",
    "regions": [
     {
      "regionID": "AT-02-03-01-01",
      "name": "Gruppo dell'Ankogel-Hochalm"
     },
     {
      "regionID": "AT-02-03-02",
      "name": "Gruppo dell'Hafner"
     }
    ],
    "snowpackStructure": {
     "comment": "La parte superiore del manto nevoso è piuttosto omogenea, con brina di superficie sulla superficie. Nelle zone in prossimità delle creste, nelle conche e nei ca"
    },
    "source": {
     "provider": {
      "name": "LWD Tirol",
      "website": "https://valanghe.report"
     }
    },
    "tendency": [
     {
      "highlights": "Con la bassa umidità dell'aria, il manto nevoso subirà un metamorfismo costruttivo, destabilizzandosi.",
      "tendencyType": "steady",
      "validTime": {
       "startTime": "2026-12-03T16:00:00+00:00",
       "endTime": "2026-12-04T16:00:00+00:00"
      }
     }
    ],
    "unscheduled": false,
    "validTime": {
     "startTime": "2026-12-02T16:00:00+00:00",
     "endTime": "2026-12-03T16:00:00+00:00"
    }
   }
  ]
 },
 "SI": {
  "bulletins": [
   {
    "avalancheActivity": {
     "comment": "Anche un piccolo carico aggiuntivo può innescare una piccola valanga su cumuli di neve soffiata. Una valanga innescata o un carico aggiuntivo altrimenti elevato",
     "highlights": "Neve nuova e soffiata in alta montagna, persistono strati deboli."
    },
    "avalancheProblems": [
     {
      "customData": {
       "ALBINA": {
        "avalancheType": "slab"
       }
      },
      "problemType": "wind_slab",
      "aspects": [
       "NE",
       "W",
       "NW",
       "E",
       "N"
      ],
      "elevation": {
       "lowerBound": "1800"
      },
      "validTimePeriod": "all_day"
     },
     {
      "customData": {
       "ALBINA": {
        "avalancheType": "slab"
       }
      },
      "problemType": "persistent_weak_layers",
      "aspects": [
       "NE",
       "NW",
       "N"
      ],
      "elevation": {
       "lowerBound": "1800"
      },
      "validTimePeriod": "all_day"
     }
    ],
    "bulletinID": "d52e8d8c-c65d-4684-8db1-f693394caa42",
    "dangerRatings": [
     {
      "mainValue": "low",
      "elevation": {
       "upperBound": "1800"
      },
      "validTimePeriod": "all_day"
     },
     {
      "mainValue": "considerable",
      "elevation": {
       "lowerBound": "1800"
      },
      "validTimePeriod": "all_day"
     }
    ],
    "highlights": "L'attuale modello di innevamento è insolito e richiede particolare attenzione e cautela!",
    "lang": "it",
    "publicationTime": "2026-02-14T16:00:00+00:00",
    "regions": [
     {
      "regionID": "SI-10",
      "name": "Southern Julian Alps"
     },
     {
      "regionID": "SI-7",
      "name": "Central Julian Alps"
     }
    ],
    "snowpackStructure": {
     "comment": "Nelle ultime 24 ore sono caduti diversi centimetri di neve fresca sopra i 1400 metri di altitudine. Al di sopra dei 1700 metri, la neve è caduta sulla superfici"
    },
    "source": {
     "provider": {
      "name": "ARSO METEO",
      "website": "https://meteo.arso.gov.si/met/sl/weather/bulletin/mountain/avalanche/bulletin/"
     }
    },
    "tendency": [
     {
      "highlights": "Lunedì sera tornerà ad essere nuvoloso, con una brezza da ovest. Sono possibili rovesci durante il giorno. Il rischio di valanghe rimarrà simile.",
      "tendencyType": "increasing",
      "validTime": {
       "startTime": "2026-02-15T16:00:00+00:00",
       "endTime": "2026-02-16T16:00:00+00:00"
      }
     }
    ],
    "unscheduled": false,
    "validTime": {
     "startTime": "2026-02-14T16:00:00+00:00",
     "endTime": "2026-02-15T16:00:00+00:00"
    }
   }
  ]
 },
 "DEBY": {
  "bulletins": [
   {
    "avalancheActivity": {
     "comment": "Die Lawinengefahr ist oberhalb der Waldgrenze erheblich, unterhalb davon gering. Das Hauptproblem ist Triebschnee. Schneebrettlawinen können leicht vom einzelne",
     "highlights": "Vorsicht vor störanfälligem Triebschnee."
    },
    "avalancheProblems": [
     {
      "customData": {
       "ALBINA": {
        "avalancheType": "slab"
       }
      },
      "problemType": "wind_slab",
      "aspects": [
       "NW",
       "N",
       "NE",
       "SE",
       "S",
       "E"
      ],
      "elevation": {
       "lowerBound": "treeline"
      },
      "validTimePeriod": "all_day"
     },
     {
      "customData": {
       "ALBINA": {
        "avalancheType": "slab"
       }
      },
      "problemType": "persistent_weak_layers",
      "aspects": [
       "NW",
       "N",
       "NE",
       "E"
      ],
      "elevation": {
       "lowerBound": "1800"
      },
      "validTimePeriod": "all_day"
     }
    ],
    "bulletinID": "cd2b295c-ccaa-427a-b724-cd164e2d5df4",
    "dangerRatings": [
     {
      "mainValue": "low",
      "elevation": {
       "upperBound": "treeline"
      },
      "validTimePeriod": "all_day"
     },
     {
      "mainValue": "considerable",
      "elevation": {
       "lowerBound": "treeline"
      },
      "validTimePeriod": "all_day"
     }
    ],
    "lang": "de",
    "publicationTime": "2026-02-14T16:00:00+00:00",
    "regions": [
     {
      "regionID": "DE-BY-12",
      "name": "Allgäuer Alpen Mitte"
     }
    ],
    "snowpackStructure": {
     "comment": "Frischer und älterer Triebschnee liegt häufig auf Graupel, Oberflächenreif oder störanfälligen, dünnen Wind- und Schmelzharschschichten. Die Verbindung zur Alts"
    },
    "source": {
     "provider": {
      "name": "LWD Bayern",
      "website": "https://lawinenwarndienst.bayern.de/"
     }
    },
    "tendency": [
     {
      "highlights": "Mit Sturm und Neuschnee zum Wochenbeginn bleibt die Lawinenlage angespannt.",
      "validTime": {
       "startTime": "2026-02-15T16:00:00+00:00",
       "endTime": "2026-02-16T16:00:00+00:00"
      }
     }
    ],
    "unscheduled": false,
    "validTime": {
     "startTime": "2026-02-14T16:00:00+00:00",
     "endTime": "2026-02-15T16:00:00+00:00"
    }
   }
  ]
 },
 "AD": {
  "bulletins": [
   {
    "bulletinID": "AD-01_2026-02-14 00:00:00+01:00",
    "dangerRatings": [
     {
      "mainValue": "high",
      "validTimePeriod": "all_day"
     }
    ],
    "publicationTime": "2026-02-14T00:00:00+01:00",
    "regions": [
     {
      "regionID": "AD-01"
     }
    ],
    "source": {
     "provider": {
      "name": "SMA",
      "website": "https://www.meteo.ad/en/snowstate"
     }
    },
    "validTime": {
     "startTime": "2026-02-14T16:00:00+01:00",
     "endTime": "2026-02-15T15:59:59+01:00"
    }
   }
  ]
 }
};

describe("providerForRegion: nuovi fornitori", () => {
  it.each([
    ["AT-07-17-01", "AT-07"],
    ["AT-02-03-01-01", "AT-02"],
    ["AT-05-19", "AT-05"],
    ["DE-BY-12", "DE-BY"],
    ["SI-7", "SI"],
    ["AD-01", "AD"],
    ["ES-CT-RF", "ES-CT"],
    ["ES-CT-L-02", "ES-CT-L"],
    ["ES-NA", "ES"],
    ["IT-32-BZ-1", "IT-32-BZ"],
  ])("%s -> %s", (regionId, expected) => {
    expect(providerForRegion(regionId)?.id).toBe(expected);
  });

  it("id sconosciuto: null", () => {
    expect(providerForRegion("XX-1")).toBeNull();
    expect(providerForRegion("SIX-1")).toBeNull();
  });

  it("id fornitori univoci", () => {
    const ids = AVALANCHE_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("fallback lingua dei file", () => {
  it("fornitori italiani: .it.json poi base", () => {
    expect(bulletinFileSuffixes(true)).toEqual([".it.json", ".json"]);
  });
  it("altri: solo base", () => {
    expect(bulletinFileSuffixes(false)).toEqual([".json"]);
  });
  it("Tirolo, Slovenia e Aran in italiano; Baviera e Andorra no", () => {
    const it = (id: string) => AVALANCHE_PROVIDERS.find((p) => p.id === id)?.italian;
    expect(it("AT-07")).toBe(true);
    expect(it("SI")).toBe(true);
    expect(it("ES-CT-L")).toBe(true);
    expect(it("DE-BY")).toBe(false);
    expect(it("AD")).toBe(false);
  });
});

describe("parsing CAAML dei nuovi fornitori", () => {
  it("Tirolo (Euregio): gradi per quota, problema, tendenza da highlights", () => {
    const [b] = parseCaamlBulletins(FX.AT07);
    expect(b.regionId).toBe("AT-02-03-01-01");
    expect(b.provider.name).toBe("LWD Tirol");
    expect(b.lang).toBe("it");
    expect(b.maxDanger).toBe(2);
    expect(b.ratings).toHaveLength(2);
    expect(b.problems[0].type).toBe("persistent_weak_layers");
    expect(b.tendency?.type).toBe("steady");
    expect(b.tendency?.comment).toMatch(/metamorfismo/);
    expect(providerForRegion(b.regionId)?.id).toBe("AT-02");
  });

  it("Slovenia: due regioni, lingua e fornitore ARSO", () => {
    const bs = parseCaamlBulletins(FX.SI);
    expect(bs).toHaveLength(2);
    expect(bs[0].regionId.startsWith("SI-")).toBe(true);
    expect(bs[0].provider.name).toBe("ARSO METEO");
    expect(bs[0].maxDanger).toBeGreaterThanOrEqual(1);
    expect(bs[0].tendency?.comment).toBeTruthy();
  });

  it("Baviera: tendenza senza tendencyType, testo tedesco", () => {
    const [b] = parseCaamlBulletins(FX.DEBY);
    expect(b.regionId.startsWith("DE-BY-")).toBe(true);
    expect(b.lang).toBe("de");
    expect(b.tendency?.type).toBeNull();
    expect(b.tendency?.comment).toBeTruthy();
  });

  it("Andorra: senza lingua né testi, solo gradi", () => {
    const [b] = parseCaamlBulletins(FX.AD);
    expect(b.regionId).toBe("AD-01");
    expect(b.lang).toBeNull();
    expect(b.maxDanger).toBe(4);
    expect(b.highlights).toBeNull();
    expect(b.tendency).toBeNull();
  });

  it("selectRegionBulletins sceglie il bollettino Tirolo in vigore", () => {
    const bs = parseCaamlBulletins(FX.AT07);
    const { current } = selectRegionBulletins(bs, Date.parse("2026-12-03T08:00:00Z"));
    expect(current.get("AT-02-03-02")?.maxDanger).toBe(2);
  });
});

describe("poligoni east-pyr", () => {
  const fc = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/lib/data/eaws-regions-east-pyr.json"), "utf8")) as GeoJSON.FeatureCollection;
  it("ogni feature appartiene a un fornitore noto", () => {
    expect(fc.features.length).toBeGreaterThan(300);
    for (const f of fc.features) {
      const id = String((f.properties as { id?: string }).id);
      expect(providerForRegion(id), id).not.toBeNull();
    }
  });
});
