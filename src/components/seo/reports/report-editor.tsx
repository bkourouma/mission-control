"use client";

/** Éditeur par blocs d'un rapport : liste ordonnée, ajout, déplacement, suppression, configuration et enregistrement. */
import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Panel } from "@/components/seo/rank/panel";
import { Badge } from "@/components/ui/badge";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { NativeSelect } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import { isAbortError } from "@/components/seo/writing/service-error";
import { BLOCK_TYPES, BLOCK_TYPE_LABELS, MAX_REPORT_BLOCKS, MAX_UPLOADED_IMAGES, reportBlocksSchema, type BlockType, type ReportBlock, type SeoReportDto } from "@/lib/seo/reports/types";
import type { ReportsCrudApi } from "./api-types";
import { BlockConfig } from "./block-config";
import { addBlock, blockLabel, blockSummary, countUploadedImages, isDirty, moveBlock, removeBlock, replaceBlock, validateBlocks } from "./editor-logic";

export function ReportEditor({ report, api, onSaved }: { report: SeoReportDto; api: ReportsCrudApi; onSaved?: (report: SeoReportDto) => void }) {
  const uid = useId();
  const [blocks, setBlocks] = useState<ReportBlock[]>(report.blocks);
  const [saved, setSaved] = useState<ReportBlock[]>(report.blocks);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [newType, setNewType] = useState<BlockType>("metric");
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const validation = useMemo(() => validateBlocks(blocks), [blocks]);
  const dirty = isDirty(blocks, saved);
  const uploads = countUploadedImages(blocks);
  const lock = useActionLock();

  const edit = (next: ReportBlock[]) => {
    setBlocks(next);
    setStatus(null);
    setError(null);
  };

  const add = () => {
    const res = addBlock(blocks, newType);
    if (res.problem || !res.added) return setNotice(res.problem ?? null);
    setNotice(null);
    edit(res.blocks);
    setOpenId(res.added.id);
  };

  const save = async () => {
    // Contrôle du contrat juste avant l'envoi : on envoie la version nettoyée par le schéma.
    const parsed = reportBlocksSchema.safeParse(blocks);
    if (!parsed.success || !lock.acquire()) return;
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const updated = await api.updateReport(report.id, { blocks: parsed.data });
      setBlocks(updated.blocks);
      setSaved(updated.blocks);
      setStatus("Rapport enregistré.");
      onSaved?.(updated);
    } catch (e) {
      if (isAbortError(e)) return;
      setError(messageEchec(e, "L'enregistrement a échoué. Réessayez dans un instant."));
    } finally {
      lock.release();
      setSaving(false);
    }
  };

  const canSave = dirty && validation.ok && !saving;

  return (
    <Panel title="Contenu du rapport" description={`${blocks.length} bloc${blocks.length > 1 ? "s" : ""} sur ${MAX_REPORT_BLOCKS} au plus. Les blocs s'affichent dans l'ordre de la liste.`}>
      {validation.general.length > 0 ? (
        <ul role="alert" className="space-y-1 text-sm text-urgent">
          {validation.general.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}

      {blocks.length === 0 ? <EmptyState bordered title="Ce rapport est vide" description="Un bloc est un morceau du rapport : un titre, un texte, un chiffre, un tableau, un graphique ou une image. Ajoutez un premier bloc ci-dessous." /> : null}

      <ol className="space-y-2" aria-label="Blocs du rapport">
        {blocks.map((block, index) => {
          const label = blockLabel(block, index);
          const open = openId === block.id;
          const errors = validation.byIndex[index] ?? [];
          const confirming = confirmId === block.id;
          const panelId = `${uid}-b-${block.id}`;
          return (
            <li key={block.id} className={`min-w-0 rounded-lg border bg-background/40 ${errors.length ? "border-urgent/60" : "border-border"}`}>
              <div className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                  <Badge variant="outline" className="shrink-0">
                    {BLOCK_TYPE_LABELS[block.type]}
                  </Badge>
                  <span className="line-clamp-2 min-w-0 flex-1 break-words text-sm" title={blockSummary(block)}>
                    {blockSummary(block)}
                  </span>
                  {errors.length ? <span className="shrink-0 text-xs font-medium text-urgent">À corriger</span> : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" variant="outline" size="icon-sm" aria-label={`Monter le bloc ${label}`} title="Monter" disabled={index === 0} onClick={() => edit(moveBlock(blocks, index, -1))}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button type="button" variant="outline" size="icon-sm" aria-label={`Descendre le bloc ${label}`} title="Descendre" disabled={index === blocks.length - 1} onClick={() => edit(moveBlock(blocks, index, 1))}>
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} aria-label={`${open ? "Réduire" : "Modifier"} le bloc ${label}`} onClick={() => setOpenId(open ? null : block.id)}>
                    {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                    {open ? "Réduire" : "Modifier"}
                  </Button>
                  {confirming ? (
                    <>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        aria-label={`Confirmer la suppression du bloc ${label}`}
                        onClick={() => {
                          edit(removeBlock(blocks, index));
                          setConfirmId(null);
                          setNotice(null);
                          if (openId === block.id) setOpenId(null);
                        }}
                      >
                        Confirmer
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                        Annuler
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="destructive" size="sm" className="min-w-11" aria-label={`Supprimer le bloc ${label}`} onClick={() => setConfirmId(block.id)}>
                      <Trash2 aria-hidden />
                      <span className="max-sm:sr-only">Supprimer</span>
                    </Button>
                  )}
                </div>
              </div>
              {errors.length ? (
                <ul role="alert" className="space-y-0.5 px-3 pb-2 text-sm text-urgent">
                  {errors.map((m) => (
                    <li key={m}>{`Bloc ${index + 1} : ${m}`}</li>
                  ))}
                </ul>
              ) : null}
              {open ? (
                <div id={panelId} className="border-t border-border p-3">
                  <BlockConfig block={block} blocks={blocks} onChange={(b) => edit(replaceBlock(blocks, index, b))} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-xs">
          <Label htmlFor={`${uid}-type`}>Type de bloc à ajouter</Label>
          <NativeSelect id={`${uid}-type`} value={newType} onChange={(e) => setNewType(e.target.value as BlockType)}>
            {BLOCK_TYPES.map((t) => (
              <option key={t} value={t}>
                {BLOCK_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={blocks.length >= MAX_REPORT_BLOCKS}>
          <Plus aria-hidden />
          Ajouter un bloc
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{`Images ajoutées : ${uploads} sur ${MAX_UPLOADED_IMAGES} au plus.`}</p>
      {notice ? (
        <p role="alert" className="text-sm text-urgent">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <Button type="button" onClick={save} disabled={!canSave}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {!dirty && !status ? <span className="text-xs text-muted-foreground">Aucune modification à enregistrer.</span> : null}
        {dirty && !validation.ok ? <span className="text-xs text-urgent">Corrigez les erreurs signalées avant d&apos;enregistrer.</span> : null}
        <div role="status" className="text-sm text-success">
          {status}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-urgent">
            {error}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}
