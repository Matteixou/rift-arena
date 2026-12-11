-- name: InsertMatch :one
INSERT INTO match (room_code, map, started_at, ended_at, player_count, seed)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id;

-- name: InsertScore :exec
INSERT INTO match_score (match_id, nickname, kills, deaths, played_on)
VALUES ($1, $2, $3, $4, $5);

-- name: Leaderboard :many
-- La meilleure manche de chaque pseudo sur la période : le plus
-- d'éliminations, puis le moins de morts, puis la plus ancienne. Les manches
-- sans élimination n'y entrent pas.
SELECT nickname, kills, deaths, played_on
FROM (
    SELECT DISTINCT ON (s.nickname)
        s.nickname, s.kills, s.deaths, s.played_on, m.ended_at
    FROM match_score s
    JOIN match m ON m.id = s.match_id
    WHERE s.played_on BETWEEN sqlc.arg(first_day)::date AND sqlc.arg(last_day)::date
      AND s.kills > 0
    ORDER BY s.nickname, s.kills DESC, s.deaths, m.ended_at
) best
ORDER BY kills DESC, deaths, ended_at, nickname
LIMIT sqlc.arg(max_rows);
