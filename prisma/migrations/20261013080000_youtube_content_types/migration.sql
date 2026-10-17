-- Les formats YouTube Analytics arrivent en camelCase (« videoOnDemand », « liveStream ») : la première version les enregistrait
-- en « VIDEOONDEMAND » / « LIVESTREAM ». On les ramène aux constantes attendues (VIDEO_ON_DEMAND, LIVE_STREAM).
UPDATE "YoutubeChannelDay" SET "contentType" = 'VIDEO_ON_DEMAND' WHERE "contentType" = 'VIDEOONDEMAND';
UPDATE "YoutubeChannelDay" SET "contentType" = 'LIVE_STREAM' WHERE "contentType" = 'LIVESTREAM';
