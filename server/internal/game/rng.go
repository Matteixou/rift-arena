package game

// RNG est un générateur pseudo-aléatoire SplitMix64. Son état tient dans un
// entier : il se copie avec le monde (Clone) et entre dans son empreinte (Hash).
type RNG struct {
	state uint64
}

// NewRNG crée un générateur à partir d'une graine.
func NewRNG(seed uint64) RNG {
	return RNG{state: seed}
}

// Uint64 rend le prochain entier pseudo-aléatoire.
func (r *RNG) Uint64() uint64 {
	r.state += 0x9e3779b97f4a7c15
	z := r.state
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// Float64 rend un réel dans [0, 1).
func (r *RNG) Float64() float64 {
	return float64(r.Uint64()>>11) / (1 << 53)
}

// Intn rend un entier dans [0, n). n doit être strictement positif.
func (r *RNG) Intn(n int) int {
	if n <= 0 {
		panic("game: Intn avec n <= 0")
	}
	return int(r.Uint64() % uint64(n))
}
