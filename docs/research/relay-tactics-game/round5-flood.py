# Round 5: arithmetic only, not a network simulation. Assumes the genuine address still works.
from math import comb
T = 30  # addresses tried per piece before giving up

def rebuild(p):  # chance that at least 6 of 10 pieces are found
    return round(100 * sum(comb(10, k) * p**k * (1 - p)**(10 - k) for k in range(6, 11)))

for M in (10, 100, 1000):  # false notices per piece per round; round 10
    print(M, "random", rebuild(min(1, T / (10 * M + 10))), "newest", rebuild(M + 1 <= T),
          "expire", rebuild(min(1, T / (M + 1))), "known", rebuild(1),
          "traitors", rebuild(2 * M + 1 <= T), "one-per-person", rebuild(3 <= T))
