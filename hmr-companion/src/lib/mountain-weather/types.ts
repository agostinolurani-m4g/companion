/** DTO del bollettino meteo montagna: nessuna dipendenza server (usabile dal client). */

export type MountainWeatherSection = { title: string; text: string };

export type MountainWeatherBulletin = {
  provider: { id: string; label: string };
  area_name: string;
  /** Epoch ms di emissione (null se il fornitore non la dichiara). */
  issued_at: number | null;
  valid_for: { from: number | null; to: number | null };
  sections: MountainWeatherSection[];
  /** Lingua del testo (BCP 47), da usare nell'attributo `lang`. */
  language: string;
  attribution: string;
  license: string;
  /** Pagina ufficiale della fonte. */
  url: string;
};

export type MeteoAlarmWarningDto = {
  level: 2 | 3 | 4;
  color: "yellow" | "orange" | "red";
  /** Titolo in italiano, es. "Allerta gialla · Neve/ghiaccio". */
  title: string;
  /** Testo originale del servizio nazionale, nella lingua `language`. */
  text: string | null;
  language: string;
  area_name: string;
  onset: string | null;
  expires: string | null;
  sent: string | null;
  web: string | null;
  /** Servizio nazionale emittente. */
  sender: string | null;
};

export type MountainWeatherPayload = {
  bulletins: MountainWeatherBulletin[];
  warnings: MeteoAlarmWarningDto[];
  /** Presente solo se per il punto esiste un feed MeteoAlarm (paesi extra-Italia). */
  warnings_source: { label: string; attribution: string; url: string } | null;
};

export const METEOALARM_ATTRIBUTION = "MeteoAlarm (meteoalarm.org) · servizi meteorologici nazionali EUMETNET · CC BY 4.0";
export const METEOALARM_URL = "https://meteoalarm.org/";

export function emptyPayload(): MountainWeatherPayload {
  return { bulletins: [], warnings: [], warnings_source: null };
}
