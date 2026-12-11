// Package migrations embarque les migrations SQL (goose) dans le binaire du
// serveur : l'image Docker ne contient que l'exécutable et le dossier shared.
package migrations

import "embed"

// FS contient les fichiers NNNN_nom.sql, appliqués dans l'ordre au démarrage.
//
//go:embed *.sql
var FS embed.FS
