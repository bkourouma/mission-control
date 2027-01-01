# Guide de design — Mission Control

Référence unique pour les écrans (ordinateur et téléphone PWA). Les primitives de `src/components/ui/` et `src/components/seo/ui/` ne se modifient pas depuis un lot : on les compose. Un manque se signale au chef de lot.

## 1. Principes

1. **L'outil s'efface devant la tâche** : contenu d'abord ; aucun bandeau, dégradé ou icône purement décoratif.
2. **Une action principale par écran** : un seul `Button` `default` visible ; les autres en `outline`, `ghost` ou dans un menu.
3. **L'indigo (`primary`) est réservé** aux actions, à la sélection et aux états actifs. Jamais pour décorer ni pour un titre.
4. **Des surfaces, pas des cartes imbriquées** : dans une carte, on sépare par l'espace, un `Separator` ou `bg-surface-sunken`.
5. **Jamais la couleur seule** : une information colorée porte aussi un mot, une icône ou un signe.
6. **Français simple** : verbes explicites (« Supprimer le site », pas « OK »), sans jargon ; une erreur dit quoi faire.
7. **Sombre par défaut**, clair et système disponibles (`ThemeToggle`) : tout écran se vérifie dans les deux thèmes.
8. **Mouvement de 150 à 250 ms**, utile seulement. `prefers-reduced-motion` est géré par `globals.css` ; en JavaScript, le tester soi-même.

## 2. Jetons (`src/app/globals.css`)

| Jeton | Rôle | Classe |
|---|---|---|
| `surface-sunken` | creux : rail, fond d'un sélecteur | `bg-surface-sunken` |
| `background` | fond de page | `bg-background` |
| `card` | carte, tableau | `bg-card` |
| `surface-raised` | élément détaché sur une carte | `bg-surface-raised` |
| `popover` | menus, dialogues, panneaux | `bg-popover` |
| `foreground` / `muted-foreground` | texte principal / secondaire | `text-foreground` / `text-muted-foreground` |
| `primary`, `ring` | action, sélection / focus | `bg-primary text-primary-foreground`, `ring-ring` |
| `secondary`, `muted`, `accent` | fonds neutres : bouton, discret, survol | `bg-secondary`, `bg-muted`, `bg-accent` |
| `border` / `border-strong` | séparations / survol, pointillés | `border-border` / `border-border-strong` |
| `input` | contour de champ (contraste 3:1) | `border-input` |
| `urgent`, `destructive` | erreur, danger | `text-urgent`, `text-destructive`, `bg-urgent/10` |
| `warning` (= `high`) | à surveiller | `text-warning`, `bg-warning/15` |
| `success` (= `ok`) | réussite | `text-success`, `bg-success/15` |
| `info` | information neutre | `text-info`, `bg-info/10` |
| `overlay` | voile derrière un panneau | `bg-overlay` |
| `chart-1` à `chart-5` | séries de graphiques | `fill-chart-1`, `var(--chart-1)` |
| `shadow-xs`…`xl` | xs carte, md menu, lg dialogue | `shadow-xs` |

Profondeur : `surface-sunken` < `background` < `card` < `surface-raised` < `popover`.

Typographie (taille/interligne en px, la couleur reste à l'appelant) : `type-page-title` 24/32, `type-section-title` 18/26, `type-card-title` 15/22, `type-body` 14/22, `type-caption` 12/18, `type-metric` 28/34 à chiffres tabulaires.

Règles :
- Les contrastes AA sont garantis par `src/components/ui/theme-contrast.test.ts` (`npx vitest run` sur ce fichier).
- Jamais de nuance en dur (`text-amber-300`, `bg-emerald-500/10`…) : uniquement les jetons.
- **Exceptions admises** : aperçus de documents imprimés ou de PDF (`reports/branding-section`, `reports/report-preview-panel`, `reports/demo-preview`), styles d'impression de la synthèse d'audit (`seo/audit/synthese/print-styles.tsx`), palettes de données des graphiques.
- Pas de `ring/50` seul comme focus : garder aussi `focus-visible:border-ring` (ou un anneau `ring-ring` plein).
- Pas de `text-muted-foreground/60` à `/80` : contraste insuffisant.
- `chart-3` et `chart-5` colorent des marques (traits, aplats), jamais du texte.
- **Compteur** (non lus, effectifs) : `rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary` (au moins 5,1:1 dans les deux thèmes, ligne active de la barre latérale comprise). `/20` est le maximum admis avec `text-primary` (4,54:1 sur `sidebar-accent` en clair) : ne jamais dépasser.
- **Fond `bg-input/*`** : `/35` au maximum (`/15` au repos et `/35` au survol en sombre dans les primitives, `/30` au plus au repos ailleurs) ; au-delà, seulement sur un champ désactivé.

## 3. Catalogue

Base : `@base-ui/react`, donc `render={…}` et non `asChild`. **Client** = une prop fonction ne peut venir que d'un fichier `"use client"` (un composant serveur ne passe que des éléments et des valeurs).

### Actions et menus

```tsx
import { Button, buttonVariants } from "@/components/ui/button"; // variant: default|outline|secondary|ghost|destructive|link ; size: default|xs|sm|lg|icon|icon-xs|icon-sm|icon-lg
<Button loading={saving} onClick={save}>Enregistrer</Button>
<Link href="/comptes" className={buttonVariants({ variant: "outline" })}>Comptes</Link> // navigation

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
<DropdownMenu><DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Plus d'actions" />}><Ellipsis /></DropdownMenuTrigger>
  <DropdownMenuContent align="end" className="w-48"><DropdownMenuItem variant="destructive" onClick={ask}>Supprimer</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
```
La largeur d'un menu suit son déclencheur : la fixer après un bouton icône. `DropdownMenuLabel` va dans un `DropdownMenuGroup`. **Client**.

```tsx
import { CommandDialog } from "@/components/ui/command"; // client ; aussi Command, type CommandItem
<CommandDialog open={open} onOpenChange={setOpen} items={[{ id: "new", label: "Nouveau contact", group: "Actions", onSelect: create }]} />
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"; // jamais la seule source d'une information
<Tooltip><TooltipTrigger render={<Button size="icon" aria-label="Actualiser" />}><RotateCw /></TooltipTrigger><TooltipContent>Actualiser</TooltipContent></Tooltip>
import { Kbd } from "@/components/ui/kbd";
<Kbd>Ctrl</Kbd> <Kbd>K</Kbd>
import { ThemeToggle } from "@/components/ui/theme-toggle"; // variant: compact (défaut, side/align) | segmented
<ThemeToggle variant="segmented" />
```

### Formulaires

```tsx
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FieldError } from "@/components/ui/field-error"; // ne rend rien sans contenu
<Label htmlFor="nom">Nom</Label>
<Input id="nom" aria-invalid={!!err} aria-describedby={err ? "nom-err" : undefined} />
<FieldError id="nom-err">{err}</FieldError>
<Textarea id="note" rows={4} />

import { NativeSelect } from "@/components/ui/native-select"; // à préférer pour une liste simple
<NativeSelect value={v} onChange={(e) => setV(e.target.value)}><option value="a">Actif</option></NativeSelect>
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select"; // client
<Select items={[{ value: "a", label: "Actif" }]} value={v} onValueChange={(x) => setV(x as string)}>
  <SelectTrigger aria-label="Statut"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="a">Actif</SelectItem></SelectContent></Select>
import { Checkbox } from "@/components/ui/checkbox"; // client
<Label><Checkbox checked={ok} onCheckedChange={setOk} /> J'accepte</Label>
import { Switch } from "@/components/ui/switch"; // client ; effet immédiat, sans « Enregistrer » ; size: default|sm
<Switch checked={on} onCheckedChange={setOn} aria-label="Alertes actives" />
import { SegmentedControl } from "@/components/ui/segmented-control"; // client ; 2 à 4 choix ; size: sm|md|lg, fullWidth
<SegmentedControl label="Vue" value={view} onValueChange={setView} options={[{ value: "list", label: "Liste" }, { value: "grid", label: "Grille" }]} />
```

### Mise en page et navigation

```tsx
import { PageShell } from "@/components/ui/page-shell"; // size: narrow (formulaires) | default | wide (grands tableaux) | full
<PageShell size="default">…</PageShell>
import { PageHeader } from "@/components/ui/page-header"; // aussi description|subtitle, icon={<Inbox />}, as="h2"
<PageHeader title="Contacts" description="Vos prospects et clients." breadcrumbs={[{ label: "CRM", href: "/crm" }, { label: "Contacts" }]} actions={<Button>Nouveau contact</Button>} />
import { Breadcrumb } from "@/components/ui/breadcrumb"; // déjà inclus dans PageHeader
<Breadcrumb items={[{ label: "Sites", href: "/seo" }, { label: "Audit" }]} />
import { Toolbar, FilterBar } from "@/components/ui/toolbar"; // client
<Toolbar label="Actions sur la sélection" scroll><Button variant="outline">Archiver</Button></Toolbar>
<FilterBar search={<Input type="search" aria-label="Rechercher" />} filters={filtres} collapsible activeCount={2} actions={exporter} />
import { ScrollRow } from "@/components/ui/scroll-row"; // client ; aussi ScrollFrame pour un tableau maison
<ScrollRow contentClassName="gap-2 items-center">{puces}</ScrollRow>
import { ScrollArea } from "@/components/ui/scroll-area";
<ScrollArea className="h-64">{liste}</ScrollArea>
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"; // client ; variant de TabsList: default|line
<Tabs defaultValue="infos"><TabsList variant="line"><TabsTrigger value="infos">Infos</TabsTrigger></TabsList><TabsContent value="infos">…</TabsContent></Tabs>
import { Separator } from "@/components/ui/separator";
<Separator orientation="vertical" />
```
Avec `FilterBar collapsible`, les filtres doivent être **contrôlés** (état chez l'appelant ou dans l'URL).
Options, désactivées par défaut : `wrap` (les filtres passent à la ligne au lieu de défiler) et `searchFullWidth` (recherche en pleine largeur sous 640 px).
`Breadcrumb` tronque les étapes intermédiaires longues (texte complet en `title`) ; la page courante reste entière.

### Contenu et données

```tsx
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter } from "@/components/ui/card"; // size: default|sm
<Card><CardHeader><CardTitle>Envois</CardTitle><CardAction>{menu}</CardAction></CardHeader><CardContent>…</CardContent></Card>
import { Badge } from "@/components/ui/badge"; // variant: default|secondary|outline|ghost|link|destructive|success|warning|info|urgent
<Badge variant="warning">En retard</Badge>
import { Avatar } from "@/components/ui/avatar"; // client ; size: sm|md|lg
<Avatar name="Awa Traoré" src={photo} decorative />
import { StatCard } from "@/components/ui/stat-card"; // aussi help, hint, icon, href, loading
<StatCard label="Délai de réponse" value="3 h" trend={{ direction: "down", label: "-1 h sur 7 j" }} lowerIsBetter />
import { Progress } from "@/components/ui/progress"; // client ; tone: default|success|warning|error ; value={null} si durée inconnue
<Progress label="Import" value={3} max={10} valueText="3 sur 10" />
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption } from "@/components/ui/table";
<Table mobileCards stickyFirstColumn scrollLabel="Factures"><TableHeader><TableRow><TableHead numeric>Montant</TableHead></TableRow></TableHeader>
  <TableBody><TableRow><TableCell numeric label="Montant">1 200 €</TableCell></TableRow></TableBody></Table>
```

### Retours et superpositions

```tsx
import { Alert } from "@/components/ui/alert"; // alias Callout ; variant: info|success|warning|error ; role="none" pour une aide permanente
<Alert variant="warning" title="Jeton expiré" action={<Button size="sm">Reconnecter</Button>}>L'envoi est suspendu.</Alert>
import { EmptyState } from "@/components/ui/empty-state"; // aussi secondaryAction, headingLevel
<EmptyState bordered icon={<Inbox />} title="Aucun contact" description="Ajoutez-en un ou importez un fichier." action={<Button>Ajouter</Button>} />
import { ErrorState } from "@/components/ui/error-state"; // client (onRetry) ; côté serveur : action={<Link …>}
<ErrorState onRetry={() => refetch()} retrying={isFetching} />
import { Skeleton } from "@/components/ui/skeleton";
<Skeleton className="h-24 w-full rounded-xl" />
import { Spinner } from "@/components/ui/spinner"; // petite zone seulement
<Spinner label="Synchronisation…" />
import { toast } from "sonner"; // <Toaster> de components/ui/sonner est déjà monté dans providers.tsx : ne pas le remonter
toast.success("Contact enregistré");
import { ConfirmDialog } from "@/components/ui/confirm-dialog"; // client ; aussi open, onOpenChange, errorMessage
<ConfirmDialog destructive trigger={<Button variant="destructive">Supprimer</Button>} title="Supprimer ce site ?" description="Cette action est définitive." confirmLabel="Supprimer le site" onConfirm={() => remove()} />
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"; // client
<Dialog><DialogTrigger render={<Button />}>Ajouter</DialogTrigger><DialogContent><DialogHeader><DialogTitle>Nouveau site</DialogTitle></DialogHeader>…<DialogFooter showCloseButton /></DialogContent></Dialog>
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetBody, SheetFooter, SheetClose } from "@/components/ui/sheet"; // client
<Sheet><SheetTrigger render={<Button variant="outline" />}>Détails</SheetTrigger><SheetContent side="right" responsive><SheetHeader><SheetTitle>Fiche</SheetTitle></SheetHeader><SheetBody>…</SheetBody><SheetFooter><SheetClose render={<Button />}>Fermer</SheetClose></SheetFooter></SheetContent></Sheet>
```
`ConfirmDialog` : `confirmDisabled` désactive la confirmation. Le bouton ne se déclenche qu'une fois jusqu'à la fermeture complète du dialogue ; après un rejet, on peut réessayer.
- Une confirmation qui lance une requête fait l'un des deux : (a) elle renvoie sa promesse — la boîte reste ouverte avec un indicateur ; au bout de 10 s, elle devient refermable et la confirmation reste verrouillée jusqu'à la fin de la requête ; ou (b) elle ferme la boîte tout de suite et l'appelant tient un verrou local (ref) qui ignore tout second déclenchement tant que la requête n'est pas terminée, avec libération en `finally`. Ce verrou est inutile seulement quand l'élément quitte la liste dès la confirmation (archivage d'un email) : il ne peut plus être déclenché. Jamais de rappel de libération passé aux options de `mutate()` de TanStack (seul le dernier appel le reçoit) : utiliser `mutateAsync().finally()` ou `onSettled` de `useMutation`.
- **Échec d'une action confirmée : un seul message, celui de la primitive** (dans la boîte si elle est ouverte, en toast si elle a été refermée). L'appelant ne fait pas de `toast.error` pour cette action : il laisse l'erreur remonter (rejet) et fournit un `errorMessage` qui **nomme l'action** (« La suppression de la tâche a échoué. »), complété du message du serveur quand il est utile : `errorMessage={failureMessage("…")}` (`components/ui/failure-message`). Une fonction partagée avec d'autres boutons garde son toast pour ces boutons seulement. **Exception, cas (b)** : la boîte est déjà fermée et la primitive ne montre rien ; l'appelant affiche lui-même un seul message d'échec, qui nomme l'action.
- **Boîte de confirmation partagée par une liste** : elle porte `key={identifiant de l'élément}` (sinon la requête en cours sur A bloque la boîte de B ; avec la clé, l'échec de A passe en toast). Une boîte remontée perd son verrou : un second envoi pour A est empêché par le verrou par élément (voir ci-dessous).
- **Titre, texte et action d'une boîte sont figés à l'ouverture** : rien ne change tant qu'elle est affichée, animation de fermeture comprise, même si les données sont rechargées. Garder la cible en mémoire avec un état d'ouverture séparé, et fermer la boîte à la réussite.
- **Suppression qui ferme une fiche ou redirige** : lancer la requête par `elementActions.run("card:<id>", …)` (un seul appel par élément, même fiche fermée puis rouverte), désactiver la confirmation avec `useElementBusy` (`confirmDisabled` et un mot d'explication), déclarer la fiche ou la page avec `useElementSheet`, puis la quitter avec `elementActions.leave(…)` : une réponse tardive ne ferme ni ne redirige rien d'autre. Pour un enregistrement, ne fermer que si `useMounted().current`.
- **Aucun dialogue de confirmation à l'intérieur d'un `<form>` ou d'un élément qui écoute le clavier** : les événements React traversent le portail. Le poser à côté.

### Kit SEO (`import { … } from "@/components/seo/ui"`)

```tsx
<SectionHeader title="Audit" description="État technique du site." actions={bouton} /> // as: h1|h2
<KpiCard label="Position moyenne" value="12,4" deltaMode="absolute" deltaAbsolute={-1.2} invertDelta sparkline={[15, 14, 12]} help="Plus bas = mieux." />
<DeltaBadge change={0.12} />  <Sparkline values={[1, 3, 2]} label="Clics sur 7 jours" />
<DataTable columns={cols} rows={rows} getRowId={(r) => r.id} searchable exportFileName="mots-cles" stickyFirstColumn /> // client ; colonnes : key, header, accessor, render, numeric, hideOnMobile
<TrendChart series={series} formatValue={formatCount} /> // client ; 4 séries au plus
<PeriodPicker defaultPeriod="28d" /> // client ; état dans l'URL
const base = useTabIds(); // client
<Tabs base={base} label="Vues" items={[{ value: "a", label: "Toutes", badge: "12" }]} value={tab} onChange={setTab} /><div {...tabPanelProps(base, tab)}>…</div>
<EmptyState icon={Search} title="Aucun mot-clé" tone="neutral" action={bouton} /> // icon = composant, pas élément
<ComingSoon description="Arrive bientôt." />  <InfoTip label="CTR" text="Part des affichages suivis d'un clic." />  <ScopeNote scopeRestricted={restricted} />
```
`DataTable` masque le choix de page quand tout tient sur une page (le décompte reste) ; sa zone de défilement est limitée à `max-h-[70vh]` avec en-tête collant. `TrendChart` élargit sa marge gauche selon la graduation la plus large.

Aussi exportés : `formatCount`, `formatPercent`, `formatPosition`, `formatDelta`, `formatShortDate`, `formatLongDate`, `relativeChange`, `seoChartColor` et `SEO_CHART_VARS`. Dans le module SEO, garder `KpiCard` et `DataTable` ; ailleurs `StatCard` et `Table`.

## 4. Motifs de page

```tsx
<PageShell>
  <PageHeader title="…" description="…" actions={<>{menuSecondaire}<Button>Action principale</Button></>} />
  <FilterBar search={…} filters={…} />
  {isPending ? <Squelette /> : isError ? <ErrorState onRetry={refetch} /> : rows.length === 0 ? <EmptyState bordered title="…" action={…} /> : <Table mobileCards>…</Table>}
</PageShell>
```
- **En-tête** : une action principale ; secondaires à côté ou dans un menu. Jamais de `shrink-0` sur un groupe d'actions large : il doit pouvoir passer à la ligne.
- **Vide** : dire à quoi sert l'écran et comment le remplir. Un filtre sans résultat propose de l'effacer.
- **Chargement** : `Skeleton` à la forme du contenu, pas de spinner au milieu de la page. **Erreur** : `ErrorState` avec « Réessayer ».
- **Succès** : `toast.success` ; échec d'une action : `toast.error` avec quoi faire.
- **Formulaires** : `Label` visible, aide en `type-caption text-muted-foreground`, `FieldError`, `Button loading` pendant l'envoi, `ConfirmDialog destructive` avant de supprimer.
- **Tableaux** : `Table` (statique, `mobileCards` avec `label` sur chaque cellule) ou `DataTable` (tri, recherche ; `hideOnMobile`) ; `numeric` pour les chiffres ; `stickyFirstColumn` si le tableau est large.
- **Rangées défilantes** (puces, onglets) : `ScrollRow`, jamais un `overflow-x-auto` maison.
- **Aucun filtre, tri ou action hors champ à 1024, 1200 et 1440 px** : les filtres passent à la ligne (`FilterBar wrap`) au lieu de défiler hors de vue.
- **`sr-only` dans une puce de `ScrollRow`** : poser `relative` sur la puce (sinon le texte masqué se positionne hors de la rangée et élargit la page).
- **Mobile** : cibles de 44 px (garanties par les primitives ; à poser seulement sur un élément maison, `pointer-coarse:min-h-11`) ; `Sheet responsive` (tiroir bas sous 768 px) ; respecter `env(safe-area-inset-*)` pour tout élément fixé à un bord.

## 5. À faire / à ne pas faire

- Faire : composer les primitives ; tester à 360 px de large, au clavier, en clair et en sombre.
- Faire : `aria-label` sur tout bouton icône ; `min-w-0` et `break-words` sur les textes libres.
- Ne pas : recréer un bouton, un onglet, un en-tête ou un dialogue à la main.
- Ne pas : utiliser `window.confirm`/`alert`, empiler des cartes, ou cacher une action au survol seul.
- Ne pas : mettre deux boutons `default` côte à côte.

## 6. Migration à faire par les lots

Chacun traite les fichiers de son périmètre.
- Fait : le filet de compatibilité du thème clair a été retiré ; un test (`src/components/ui/theme-contrast.test.ts`) refuse les textes en nuance codée en dur.
- `src/components/crm/parts.tsx` (`PageHeader` local) → `components/ui/page-header` ; `seo/shell/positions-tabs.tsx` → `ScrollRow`.
- Retirer les `pointer-coarse:h-10`/`h-11` posés à la main **sur des primitives** (elles garantissent 44 px).
- `src/app/manifest.ts` et `src/app/pwa-icon/[size]/route.tsx` : `#14161f` → `#0c0f16` (`--browser-chrome` du thème sombre).
- `seo/audit/synthese/print-styles.tsx` : redéfinir aussi `--primary`, `--success`, `--warning` pour l'impression.
- Coquille (lot 1) : poser `ThemeToggle`.
