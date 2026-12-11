-- Manches terminées et scores de chaque joueur (cahier des charges, section 7).
-- L'état des parties en cours reste en mémoire dans le serveur.

-- +goose Up
CREATE TABLE match (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code    TEXT        NOT NULL,
    map          TEXT        NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL,
    ended_at     TIMESTAMPTZ NOT NULL,
    player_count SMALLINT    NOT NULL CHECK (player_count BETWEEN 1 AND 10),
    seed         BIGINT      NOT NULL          -- pour rejouer la manche (US-13)
);

CREATE TABLE match_score (
    match_id  UUID     NOT NULL REFERENCES match(id) ON DELETE CASCADE,
    nickname  TEXT     NOT NULL CHECK (char_length(nickname) BETWEEN 3 AND 16),
    kills     SMALLINT NOT NULL CHECK (kills >= 0),
    deaths    SMALLINT NOT NULL CHECK (deaths >= 0),
    played_on DATE     NOT NULL,
    PRIMARY KEY (match_id, nickname)
);

-- Classement : un meilleur score par pseudo et par jour
CREATE INDEX idx_score_leaderboard ON match_score (played_on, kills DESC);

-- +goose Down
DROP TABLE match_score;
DROP TABLE match;
