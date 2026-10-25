"use client";

/** Formulaire de configuration d'un bloc : uniquement les choix autorisés par le contrat des rapports. */
import { useId, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  BLOCK_PERIODS,
  BLOCK_PERIOD_LABELS,
  REPORT_SOURCES,
  REPORT_SOURCE_LABELS,
  checkLogoContent,
  isReportSource,
  type BlockPeriod,
  type DataBlock,
  type HeadingBlock,
  type ImageBlock,
  type ReportBlock,
  type TextBlock,
} from "@/lib/seo/reports/types";
import { LIMIT_RANGE, changeSource, clampInt, imageFileProblem, selectableDimensions, selectableMeasures, sourceSupports, sourceUnsupportedReason, splitDataUrl, toggleMeasure, uploadImageProblem } from "./editor-logic";

const TEXT_MAX = 5000;

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

const CHECK = "size-4 shrink-0 accent-primary pointer-coarse:size-5";

function DataConfig({ block, onChange }: { block: DataBlock; onChange: (b: ReportBlock) => void }) {
  const uid = useId();
  const measures = selectableMeasures(block);
  const dimensions = selectableDimensions(block);
  const multi = block.type === "table" || block.type === "line";
  const max = block.type === "table" ? 4 : 3;
  const upd = (patch: Partial<DataBlock>) => onChange({ ...block, ...patch } as ReportBlock);

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Titre (facultatif)" htmlFor={`${uid}-title`}>
        <Input id={`${uid}-title`} value={block.title ?? ""} maxLength={100} onChange={(e) => upd({ title: e.target.value === "" ? undefined : e.target.value })} />
      </Field>
      <Field label="Source de données" htmlFor={`${uid}-source`}>
        <NativeSelect id={`${uid}-source`} value={block.source} onChange={(e) => isReportSource(e.target.value) && onChange(changeSource(block, e.target.value))}>
          {REPORT_SOURCES.map((s) => (
            <option key={s} value={s} disabled={!sourceSupports(block.type, s)}>
              {REPORT_SOURCE_LABELS[s]}
              {sourceSupports(block.type, s) ? "" : ` (${sourceUnsupportedReason(block.type, s)})`}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Période du bloc" htmlFor={`${uid}-period`}>
        <NativeSelect id={`${uid}-period`} value={block.period} onChange={(e) => upd({ period: e.target.value as BlockPeriod })}>
          {BLOCK_PERIODS.map((p) => (
            <option key={p} value={p}>
              {BLOCK_PERIOD_LABELS[p]}
            </option>
          ))}
        </NativeSelect>
      </Field>

      {multi ? (
        <fieldset className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">{`Mesures (1 à ${max})`}</legend>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            {measures.map((m) => {
              const checked = (block as { measures: string[] }).measures.includes(m.id);
              const full = !checked && (block as { measures: string[] }).measures.length >= max;
              return (
                <label key={m.id} className={`flex min-h-6 items-center gap-2 text-sm ${full ? "opacity-50" : ""}`}>
                  <input type="checkbox" className={CHECK} checked={checked} disabled={full} onChange={() => onChange(toggleMeasure(block as Extract<DataBlock, { type: "table" | "line" }>, m.id))} />
                  <span className="min-w-0 break-words">{m.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <Field label="Mesure" htmlFor={`${uid}-measure`} hint={block.type === "donut" ? "Un anneau ne répartit que des nombres." : undefined}>
          <NativeSelect id={`${uid}-measure`} value={(block as { measure: string }).measure} onChange={(e) => upd({ measure: e.target.value } as Partial<DataBlock>)}>
            {measures.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}

      {block.type !== "metric" && block.type !== "line" ? (
        <Field label="Dimension" htmlFor={`${uid}-dim`}>
          <NativeSelect id={`${uid}-dim`} value={block.dimension} onChange={(e) => upd({ dimension: e.target.value } as Partial<DataBlock>)}>
            {dimensions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      ) : null}

      {block.type === "metric" || block.type === "line" ? (
        <label className="flex min-h-8 items-center gap-2 self-end text-sm">
          <input type="checkbox" className={CHECK} checked={block.compare} onChange={(e) => upd({ compare: e.target.checked } as Partial<DataBlock>)} />
          Comparer à la période précédente
        </label>
      ) : null}

      {block.type === "table" ? (
        <>
          <Field label="Trier sur" htmlFor={`${uid}-sort`}>
            <NativeSelect id={`${uid}-sort`} value={block.sortBy ?? block.measures[0]} onChange={(e) => upd({ sortBy: e.target.value } as Partial<DataBlock>)}>
              {block.measures.map((id) => (
                <option key={id} value={id}>
                  {measures.find((m) => m.id === id)?.label ?? id}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Sens du tri" htmlFor={`${uid}-dir`}>
            <NativeSelect id={`${uid}-dir`} value={block.sortDir} onChange={(e) => upd({ sortDir: e.target.value === "asc" ? "asc" : "desc" } as Partial<DataBlock>)}>
              <option value="desc">Du plus grand au plus petit</option>
              <option value="asc">Du plus petit au plus grand</option>
            </NativeSelect>
          </Field>
        </>
      ) : null}

      {block.type === "table" || block.type === "bar" || block.type === "donut" ? (
        <Field label={`Nombre de lignes (${LIMIT_RANGE[block.type].min} à ${LIMIT_RANGE[block.type].max})`} htmlFor={`${uid}-limit`}>
          <Input
            id={`${uid}-limit`}
            type="number"
            inputMode="numeric"
            min={LIMIT_RANGE[block.type].min}
            max={LIMIT_RANGE[block.type].max}
            value={block.limit}
            onChange={(e) => upd({ limit: clampInt(Number(e.target.value), LIMIT_RANGE[block.type].min, LIMIT_RANGE[block.type].max, block.limit) } as Partial<DataBlock>)}
          />
        </Field>
      ) : null}
    </div>
  );
}

function HeadingConfig({ block, onChange }: { block: HeadingBlock; onChange: (b: ReportBlock) => void }) {
  const uid = useId();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_12rem]">
      <Field label="Texte du titre" htmlFor={`${uid}-text`}>
        <Input id={`${uid}-text`} value={block.text} maxLength={150} onChange={(e) => onChange({ ...block, text: e.target.value })} />
      </Field>
      <Field label="Niveau" htmlFor={`${uid}-level`}>
        <NativeSelect id={`${uid}-level`} value={block.level} onChange={(e) => onChange({ ...block, level: Number(e.target.value) as 1 | 2 | 3 })}>
          <option value={1}>Niveau 1 (principal)</option>
          <option value={2}>Niveau 2</option>
          <option value={3}>Niveau 3</option>
        </NativeSelect>
      </Field>
    </div>
  );
}

function TextConfig({ block, onChange }: { block: TextBlock; onChange: (b: ReportBlock) => void }) {
  const uid = useId();
  const over = block.text.length > TEXT_MAX;
  return (
    <Field label="Texte" htmlFor={`${uid}-text`}>
      <Textarea id={`${uid}-text`} rows={6} value={block.text} aria-describedby={`${uid}-count`} onChange={(e) => onChange({ ...block, text: e.target.value })} />
      <p id={`${uid}-count`} className={`text-xs ${over ? "text-urgent" : "text-muted-foreground"}`}>
        {`${block.text.length.toLocaleString("fr-FR")} / ${TEXT_MAX.toLocaleString("fr-FR")} caractères`}
      </p>
    </Field>
  );
}

function ImageConfig({ block, blocks, onChange }: { block: ImageBlock; blocks: readonly ReportBlock[]; onChange: (b: ReportBlock) => void }) {
  const uid = useId();
  const [fileError, setFileError] = useState<string | null>(null);

  const chooseSource = (source: ImageBlock["source"]) => {
    setFileError(null);
    if (source === "upload") {
      const limit = uploadImageProblem(blocks, block.id);
      if (limit) {
        setFileError(limit);
        return;
      }
      onChange({ type: "image", id: block.id, alt: block.alt, source });
    } else onChange({ type: "image", id: block.id, alt: block.alt, source });
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    // Type et taille sont contrôlés avant de lire le fichier ; le contenu l'est ensuite (signature, base64).
    const early = imageFileProblem(file);
    if (early) {
      setFileError(early);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setFileError("Le fichier n'a pas pu être lu.");
    reader.onload = () => {
      const parts = typeof reader.result === "string" ? splitDataUrl(reader.result) : null;
      if (!parts) return setFileError("Le fichier n'a pas pu être lu.");
      const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
      const problem = checkLogoContent(mime, parts.data);
      if (problem) return setFileError(problem);
      setFileError(null);
      onChange({ ...block, source: "upload", mime, data: parts.data });
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Origine de l'image" htmlFor={`${uid}-source`}>
        <NativeSelect id={`${uid}-source`} value={block.source} onChange={(e) => chooseSource(e.target.value === "upload" ? "upload" : "branding_logo")}>
          <option value="branding_logo">Logo de la structure</option>
          <option value="upload">Image ajoutée</option>
        </NativeSelect>
      </Field>
      <Field label="Texte alternatif (obligatoire)" htmlFor={`${uid}-alt`} hint="Décrit l'image pour les personnes qui ne la voient pas.">
        <Input id={`${uid}-alt`} value={block.alt} maxLength={200} required aria-required="true" onChange={(e) => onChange({ ...block, alt: e.target.value })} />
      </Field>
      {block.source === "upload" ? (
        <Field label="Fichier (PNG ou JPEG, 300 Ko au plus)" htmlFor={`${uid}-file`} hint={block.data ? "Une image est enregistrée dans ce bloc. Choisissez un fichier pour la remplacer." : "Aucune image choisie pour le moment."}>
          <Input id={`${uid}-file`} type="file" accept="image/png,image/jpeg" onChange={(e) => onFile(e.target.files?.[0])} />
        </Field>
      ) : null}
      {fileError ? (
        <p role="alert" className="text-sm text-urgent sm:col-span-2">
          {fileError}
        </p>
      ) : null}
    </div>
  );
}

/** Configuration du bloc `block`. `blocks` sert au contrôle du nombre d'images ajoutées. */
export function BlockConfig({ block, blocks, onChange }: { block: ReportBlock; blocks: readonly ReportBlock[]; onChange: (b: ReportBlock) => void }) {
  switch (block.type) {
    case "heading":
      return <HeadingConfig block={block} onChange={onChange} />;
    case "text":
      return <TextConfig block={block} onChange={onChange} />;
    case "image":
      return <ImageConfig block={block} blocks={blocks} onChange={onChange} />;
    default:
      return <DataConfig block={block} onChange={onChange} />;
  }
}
