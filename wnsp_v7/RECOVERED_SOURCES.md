# Recovered WNSP v7 / v10 Python sources (20 files)

These 20 files (17 modules, plus `physics/__init__.py`, `physics/constants.py` and `substrate_v3_research.py` from the same commit) in this folder were missing until 3 Dec 2026; only compiled Python cache files
(`wnsp_v7/__pycache__/*.cpython-311.pyc`) remained. Cache files are machine
bytecode, not encryption, which is why they looked unreadable.

Source: git commit `66b0a072` (7 Dec 2025, "NexusOS v6-v10 Complete Upgrades"),
which survives only under the rewritten-history ref
`refs/original/refs/remotes/origin/main`. Recovered read-only with `git show`
on 3 Dec 2026; then moved back into `wnsp_v7/` with founder approval. Historical research code: not used by the app and not independently validated.

Check: each file's byte size equals the size recorded in its cache file, and
compiling it with Python 3.11 reproduces the cached bytecode (instructions,
names, constants, line numbers) exactly.

| File | Bytes | Matches cache | SHA-256 |
|---|---|---|---|
| substrate_v3_enhanced.py | 28944 | yes | 76200379e9e52d5cc9c12557d19625437bf5a4ce10b95a2afad1acb831f7450b |
| wnsp_adaptive_encoding_v2.py | 18083 | yes | c1485a7072418373499bdc9ebf19c8ed982b31269e0e2036330255f4d916441b |
| wnsp_coherent_networks_v91.py | 33883 | yes | 7a27b48d566bdfb6750817eb0cdaffd1a5493254fecf2da667e01c6fd2de4e7c |
| wnsp_extended_bands.py | 11939 | yes | a9fae2112176068400f316b885701b4c88b2cb6b7da6eb0c6046053d5132cff9 |
| wnsp_field_theory_v10.py | 30039 | yes | af3aab5596b46454039a3f4340269855814bf73c1ccbf03e2a09bc0e7e4646fd |
| wnsp_frequency_comb.py | 11322 | yes | 43e93e3f95d76f4e6a17c6639bcf0d1ccfb2901bb12cafd88724a328a043804b |
| wnsp_gravitational_coupling.py | 12952 | yes | 6501fd2b44df625d82bd8696635bbce59743cbf1654857e549e7010cbe22200c |
| wnsp_metamaterials.py | 13082 | yes | 9f35f9829c693a482a72af356d575691f9f9b5ba9989d5d9826dd04f099f4b92 |
| wnsp_multiscale_v92.py | 29607 | yes | 4e201cb8da54db3e5adc80fa7acd0f39dded7ea96acab2b95781f8c4c10b229b |
| wnsp_protocol_v5.py | 19889 | yes | 61ed87435fe039f9259b493dc5ffecabb329036da774345c0a35edeaf39a548f |
| wnsp_quantum_entanglement.py | 17977 | yes | d89b6ec6bbdb3cc6a49829a7d23e30a941ce9701f63b25ed699b03a7e5668e9d |
| wnsp_squeezed_light.py | 15480 | yes | 58d4eff4d6fc20806a680dcafa124ac53c3cc36c668cda468a5104f3004c2bf1 |
| wnsp_topological_photonics.py | 14307 | yes | 0df8eb35de7eb2530fbb6f765f8c33255e36a68dfb4725b3c733e6623305cb10 |
| wnsp_unified_substrate_v9.py | 25819 | yes | 8a59ef055ef15e86c2bcbc11fbd218bfa2390117d32e720736557e1fbe70ea6d |
| wnsp_vacuum_energy.py | 13767 | yes | 59b6e7054811edeb5b411c28f4f01b5771359f68c76feaf49a9b92cf0c76e567 |
| wnsp_wavelength_encoding.py | 17188 | yes | 4e629f21369793125ca27193891a8168de14c16f38823746308f18ca5efa4264 |
| wnsp_wavelength_states.py | 20176 | yes | ebf412e143863f8c540fff67c3eaecd6a586bc89dadd83590d29da818b76f9cd |
| physics/__init__.py | 285 | yes | 3030bc8973daf6c2a04e08f166b1df6ede148fd6e87499329f384736edcf2e69 |
| physics/constants.py | 10409 | yes | 77c51c99619b6cb5b3d195898657a54ebb53da82d9cb5a14ae9d5ccc824676c4 |
| substrate_v3_research.py | 27414 | no cache file (not checkable) | 07801dea6dc0aaf027bd5bedaf2a5116bbdfc8d7cd6bfb229b32f59c6d4d82e9 |
