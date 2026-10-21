-- Index couvrant pour « CTR par position » (additif) : lecture par plage de dates sans toucher la table GscRow.
-- Mesuré sur 1,46 M de lignes : 12 mois 2,3 s → 1,5 s, 28 jours 220 → 70 ms. Création : environ 4 s pour 1,5 M de lignes.
-- CreateIndex
CREATE INDEX "GscRow_siteId_date_position_clicks_impressions_idx" ON "GscRow"("siteId", "date", "position", "clicks", "impressions");
