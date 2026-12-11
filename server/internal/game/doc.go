// Package game est la simulation pure de Rift Arena : monde, déplacement, armes,
// dégâts, réapparition et manches.
//
// Le paquet ne fait aucune I/O et n'appelle ni time.Now ni le générateur
// aléatoire global : il prend un état et des inputs, et rend un nouvel état.
// L'aléatoire vient d'un générateur à graine (RNG) qui fait partie de l'état,
// ce qui rend toute manche rejouable bit pour bit à partir de sa graine et de
// ses inputs.
//
// Les positions sont des entiers en dixièmes d'unité (FixedScale), la précision
// du snapshot réseau. Le déplacement est ainsi exact et identique à sa copie
// TypeScript (client/src/game/movement.ts), vérifiée par un fichier de
// référence partagé (shared/testdata/movement.golden.json).
package game
