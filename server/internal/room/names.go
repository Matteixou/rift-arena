package room

import (
	_ "embed"
	"strings"
)

//go:embed banned_words.txt
var bannedWordsFile string

// bannedWord est un mot interdit dans les pseudos (voir banned_words.txt).
type bannedWord struct {
	word  string
	exact bool // refusé seulement s'il forme tout le pseudo
}

var bannedWords = parseBannedWords(bannedWordsFile)

func parseBannedWords(file string) []bannedWord {
	var words []bannedWord
	for line := range strings.Lines(file) {
		w := strings.ToLower(strings.TrimSpace(line))
		if w == "" || strings.HasPrefix(w, "#") {
			continue
		}
		exact := strings.HasPrefix(w, "=")
		words = append(words, bannedWord{word: strings.TrimPrefix(w, "="), exact: exact})
	}
	return words
}

// leet remplace les chiffres utilisés comme lettres (« c0nn4rd »).
var leet = strings.NewReplacer("0", "o", "1", "i", "3", "e", "4", "a", "5", "s", "7", "t", "8", "b")

// nameAllowed indique si un pseudo déjà valide ne contient aucun mot interdit.
func nameAllowed(name string) bool {
	lower := strings.ToLower(name)
	lettersOnly := keepLetters(lower)
	unleeted := keepLetters(leet.Replace(lower))
	for _, b := range bannedWords {
		if b.exact {
			if lettersOnly == b.word || unleeted == b.word {
				return false
			}
		} else if strings.Contains(lettersOnly, b.word) || strings.Contains(unleeted, b.word) {
			return false
		}
	}
	return true
}

func keepLetters(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' {
			return r
		}
		return -1
	}, s)
}
