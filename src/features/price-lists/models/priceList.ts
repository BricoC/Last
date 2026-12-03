export interface ListinoGeneraleRow {
  id: string;
  source_table: "listino_generale" | "listini_vari";
  cat: string | null;
  fornitore: string | null;
  codice_articolo: string | null;
  data_ref: string | null;
  descrizione: string;
  descrizione_rich?: string | null;
  um: string | null;
  perc_pub: number | null;
  prezzo_pubblico: number | null;
  perc_prof: number | null;
  prezzo_profess: number | null;
  perc_fatt: number | null;
  prezzo_fattura: number | null;
  prezzo_acquisto: number | null;
  aumento: number | null;
  r1: number | null;
  maga: number | null;
  r2: number | null;
  perc_iva: number | null;
  note: string | null;
  created_at?: string;
  updated_at?: string;
  sync_revision?: string | null;
  remote_sync_revision?: string | null;
  cloud_write_key?: string | null;
}

export interface ListinoClienteRow {
  id: string;
  cliente: string;
  fornitore?: string | null;
  codice_articolo: string | null;
  descrizione: string;
  descrizione_rich?: string | null;
  prezzo_fattura: number | null;
  prezzo_acquisto: number | null;
  acquisto_eur?: number | null;
  perc_acquisto?: number | null;
  data_acquisto?: string | null;
  acquisto_old?: string | null;
  acquisto_old_rich?: string | null;
  ricarico: string | null;
  data_ref?: string | null;
  note: string | null;
  note_rich?: string | null;
  note1: string | null;
  note1_rich?: string | null;
  note2: string | null;
  note2_rich?: string | null;
  created_at?: string;
  updated_at?: string;
  sync_revision?: string | null;
  remote_sync_revision?: string | null;
  cloud_write_key?: string | null;
}

export interface TrashListinoClienteRow extends ListinoClienteRow {
  deleted_at: string;
  deleted_by?: string | null;
}

export interface PriceListLogEntry {
  id: number;
  row_id?: string | null;
  created_at: string;
  tipo_listino: string;
  cliente: string;
  codice_articolo: string;
  descrizione: string | null;
  campo_modificato: string;
  vecchio_valore: number | null;
  nuovo_valore: number | null;
  vecchio_testo?: string | null;
  nuovo_testo?: string | null;
  variazione_pct: number | null;
  operatore: string;
  motivo: string | null;
}

export interface TrashListinoRow extends ListinoGeneraleRow {
  deleted_at: string;
  deleted_by?: string | null;
}
