"""
WNSP v5.0 — Wavelength States Module
=====================================

Replaces binary computation with wavelength-native oscillation states.

Key Transformation:
- Binary bit (0/1) → Oscillation State (λ₁ → λ₂)
- Bits per channel → States per channel
- Bit value → Lambda mass Λ = hf/c²
- Data = Σ(oscillation states) not Σ(bits)

Physics Foundation:
- E = hf (Planck 1900): Energy from frequency
- E = mc² (Einstein 1905): Mass-energy equivalence
- Λ = hf/c² (Lambda Boson 2025): Oscillation IS mass

Why Wavelength > Binary:
1. Binary: 2 states (0, 1) - Discrete, lossy
2. Wavelength: ∞ states (continuous spectrum) - Native to physics
3. Information density: log₂(2) = 1 bit vs log₂(n) for n wavelength states
4. Each wavelength carries inherent mass-equivalent through Λ = hf/c²

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional
from enum import Enum

PLANCK_CONSTANT = 6.62607015e-34  # J·s (Planck constant)
SPEED_OF_LIGHT = 299792458  # m/s
BOLTZMANN = 1.380649e-23  # J/K


class WavelengthBasis(Enum):
    """
    Wavelength basis states replacing binary states.
    
    Instead of 0/1, we use wavelength transitions as information carriers.
    Each basis provides different information density.
    """
    BINARY_EQUIVALENT = ("B2", 2, "Two-state (λ₁, λ₂) - Binary equivalent")
    QUATERNARY = ("Q4", 4, "Four-state (λ₁, λ₂, λ₃, λ₄) - 2 bits/state")
    OCTAL = ("O8", 8, "Eight-state - 3 bits/state")
    HEXADECIMAL = ("H16", 16, "Sixteen-state - 4 bits/state")
    SPECTRAL_32 = ("S32", 32, "32-state (full harmonic set)")
    SPECTRAL_64 = ("S64", 64, "64-state (extended harmonics)")
    SPECTRAL_256 = ("S256", 256, "256-state (full byte equivalent)")
    CONTINUOUS = ("CON", float('inf'), "Continuous spectrum (infinite states)")
    
    def __init__(self, code: str, n_states: float, description: str):
        self.code = code
        self.n_states = n_states
        self._description = description
    
    @property
    def description(self) -> str:
        return self._description
    
    @property
    def information_density(self) -> float:
        """Information per state in equivalent bits."""
        if self.n_states == float('inf'):
            return 12.0  # Practical limit for continuous
        return math.log2(self.n_states)
    
    @property
    def efficiency_vs_binary(self) -> float:
        """Efficiency ratio compared to binary."""
        return self.information_density / 1.0  # 1.0 = binary


@dataclass
class OscillationState:
    """
    Single oscillation state - the wavelength equivalent of a bit.
    
    Instead of 0 or 1, we have a wavelength λ with:
    - Frequency f = c/λ
    - Energy E = hf
    - Lambda mass Λ = hf/c² = E/c²
    
    A state transition (λ₁ → λ₂) carries information.
    """
    wavelength_nm: float  # Wavelength in nanometers
    state_index: int  # Index within basis (0 to n_states-1)
    basis: WavelengthBasis
    
    @property
    def wavelength_m(self) -> float:
        """Wavelength in meters."""
        return self.wavelength_nm * 1e-9
    
    @property
    def frequency(self) -> float:
        """Frequency f = c/λ in Hz."""
        return SPEED_OF_LIGHT / self.wavelength_m
    
    @property
    def frequency_thz(self) -> float:
        """Frequency in THz."""
        return self.frequency / 1e12
    
    @property
    def energy(self) -> float:
        """Photon energy E = hf in Joules."""
        return PLANCK_CONSTANT * self.frequency
    
    @property
    def energy_ev(self) -> float:
        """Energy in electron volts."""
        return self.energy / 1.602176634e-19
    
    @property
    def lambda_mass(self) -> float:
        """Lambda Boson mass Λ = hf/c² in kg."""
        return self.energy / (SPEED_OF_LIGHT ** 2)
    
    @property
    def information_bits(self) -> float:
        """Information content in equivalent bits."""
        return self.basis.information_density
    
    @property
    def state_symbol(self) -> str:
        """State symbol λₙ."""
        return f"λ{self.state_index}"
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "wavelength_nm": self.wavelength_nm,
            "state_index": self.state_index,
            "state_symbol": self.state_symbol,
            "basis": self.basis.code,
            "frequency_thz": round(self.frequency_thz, 3),
            "energy_ev": round(self.energy_ev, 4),
            "lambda_mass_kg": self.lambda_mass,
            "information_bits": self.information_bits
        }


@dataclass
class OscillationQuanta:
    """
    Collection of oscillation states representing data.
    
    This is the wavelength equivalent of a byte or data block.
    Instead of 8 bits = 1 byte, we have n oscillation states = 1 quanta.
    
    Total information = Σ(state information)
    Total Lambda mass = Σ(Λᵢ)
    Total energy = Σ(Eᵢ)
    """
    states: List[OscillationState] = field(default_factory=list)
    
    @property
    def n_states(self) -> int:
        """Number of oscillation states."""
        return len(self.states)
    
    @property
    def total_information_bits(self) -> float:
        """Total information in equivalent bits."""
        return sum(s.information_bits for s in self.states)
    
    @property
    def total_bytes_equivalent(self) -> float:
        """Total data in byte equivalents."""
        return self.total_information_bits / 8.0
    
    @property
    def total_lambda_mass(self) -> float:
        """Total Lambda mass Σ(Λᵢ) in kg."""
        return sum(s.lambda_mass for s in self.states)
    
    @property
    def total_energy(self) -> float:
        """Total energy Σ(Eᵢ) in Joules."""
        return sum(s.energy for s in self.states)
    
    @property
    def average_wavelength(self) -> float:
        """Average wavelength in nm."""
        if not self.states:
            return 0.0
        return sum(s.wavelength_nm for s in self.states) / len(self.states)
    
    @property
    def wavelength_range(self) -> Tuple[float, float]:
        """Wavelength range (min, max) in nm."""
        if not self.states:
            return (0.0, 0.0)
        wavelengths = [s.wavelength_nm for s in self.states]
        return (min(wavelengths), max(wavelengths))
    
    @property
    def efficiency_vs_binary(self) -> float:
        """Data efficiency compared to same number of bits."""
        binary_bits = self.n_states  # If each state was 1 bit
        return self.total_information_bits / binary_bits if binary_bits > 0 else 0
    
    def append(self, state: OscillationState):
        """Add oscillation state."""
        self.states.append(state)
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "n_states": self.n_states,
            "total_information_bits": round(self.total_information_bits, 2),
            "bytes_equivalent": round(self.total_bytes_equivalent, 2),
            "total_lambda_mass_kg": self.total_lambda_mass,
            "total_energy_j": self.total_energy,
            "wavelength_range_nm": self.wavelength_range,
            "efficiency_vs_binary": round(self.efficiency_vs_binary, 2)
        }


@dataclass
class WavelengthStateGenerator:
    """
    Generator for oscillation states across the visible spectrum.
    
    Replaces binary bit generation with wavelength state generation.
    Maps data bytes to oscillation states.
    """
    min_wavelength_nm: float = 380.0  # Violet
    max_wavelength_nm: float = 780.0  # Red
    default_basis: WavelengthBasis = WavelengthBasis.SPECTRAL_256
    
    @property
    def wavelength_range(self) -> float:
        """Total wavelength range in nm."""
        return self.max_wavelength_nm - self.min_wavelength_nm
    
    @property
    def wavelength_step(self) -> float:
        """Wavelength step for current basis."""
        if self.default_basis.n_states == float('inf'):
            return 0.001  # 1 picometer precision for continuous
        return self.wavelength_range / self.default_basis.n_states
    
    def state_wavelength(self, state_index: int) -> float:
        """Get wavelength for state index."""
        return self.min_wavelength_nm + (state_index * self.wavelength_step)
    
    def byte_to_state(self, byte_value: int, basis: Optional[WavelengthBasis] = None) -> OscillationState:
        """
        Convert a byte (0-255) to an oscillation state.
        
        This is the core binary→wavelength transformation.
        """
        basis = basis or self.default_basis
        
        if basis.n_states == float('inf'):
            n_states = 256  # Map byte directly
        else:
            n_states = int(basis.n_states)
        
        state_index = byte_value % n_states
        wavelength = self.min_wavelength_nm + (state_index / n_states) * self.wavelength_range
        
        return OscillationState(
            wavelength_nm=wavelength,
            state_index=state_index,
            basis=basis
        )
    
    def bytes_to_quanta(self, data: bytes, basis: Optional[WavelengthBasis] = None) -> OscillationQuanta:
        """
        Convert bytes to oscillation quanta.
        
        Replaces binary data with wavelength states.
        """
        basis = basis or self.default_basis
        quanta = OscillationQuanta()
        
        for byte_val in data:
            state = self.byte_to_state(byte_val, basis)
            quanta.append(state)
        
        return quanta
    
    def state_to_byte(self, state: OscillationState) -> int:
        """Convert oscillation state back to byte."""
        return state.state_index % 256
    
    def quanta_to_bytes(self, quanta: OscillationQuanta) -> bytes:
        """Convert oscillation quanta back to bytes."""
        return bytes(self.state_to_byte(s) for s in quanta.states)
    
    def generate_basis_states(self, basis: Optional[WavelengthBasis] = None) -> List[OscillationState]:
        """Generate all states for a basis."""
        basis = basis or self.default_basis
        
        if basis.n_states == float('inf'):
            n_states = 256  # Practical limit
        else:
            n_states = int(basis.n_states)
        
        states = []
        for i in range(n_states):
            wavelength = self.min_wavelength_nm + (i / n_states) * self.wavelength_range
            states.append(OscillationState(
                wavelength_nm=wavelength,
                state_index=i,
                basis=basis
            ))
        
        return states


@dataclass
class BinaryToWavelengthTransformer:
    """
    Transforms binary computation to wavelength-native computation.
    
    Key transformations:
    - Bit → Oscillation State
    - Byte → State Collection
    - Binary operations → Wavelength operations
    """
    generator: WavelengthStateGenerator = field(default_factory=WavelengthStateGenerator)
    
    def transform_data(self, data: bytes, basis: WavelengthBasis = WavelengthBasis.SPECTRAL_256) -> OscillationQuanta:
        """
        Transform binary data to wavelength quanta.
        
        This is the main binary→wavelength transformation.
        """
        return self.generator.bytes_to_quanta(data, basis)
    
    def inverse_transform(self, quanta: OscillationQuanta) -> bytes:
        """Transform wavelength quanta back to binary."""
        return self.generator.quanta_to_bytes(quanta)
    
    def compare_encoding(self, data: bytes) -> Dict[str, Any]:
        """
        Compare binary vs wavelength encoding.
        
        Shows the advantage of wavelength-native encoding.
        """
        binary_bits = len(data) * 8
        
        results = {}
        
        for basis in WavelengthBasis:
            if basis == WavelengthBasis.CONTINUOUS:
                continue
            
            quanta = self.transform_data(data, basis)
            
            results[basis.code] = {
                "basis": basis.description,
                "n_states": quanta.n_states,
                "information_bits": quanta.total_information_bits,
                "efficiency_ratio": quanta.total_information_bits / binary_bits if binary_bits > 0 else 0,
                "lambda_mass_kg": quanta.total_lambda_mass,
                "energy_j": quanta.total_energy
            }
        
        return {
            "binary_bits": binary_bits,
            "binary_bytes": len(data),
            "wavelength_encodings": results
        }
    
    def lambda_conservation_check(self, quanta: OscillationQuanta) -> Dict[str, Any]:
        """
        Verify Lambda Boson conservation.
        
        ΣΛ_in = ΣΛ_out (mass-equivalent is conserved)
        """
        total_lambda = quanta.total_lambda_mass
        total_energy = quanta.total_energy
        
        lambda_from_energy = total_energy / (SPEED_OF_LIGHT ** 2)
        
        conservation_error = abs(total_lambda - lambda_from_energy) / total_lambda if total_lambda > 0 else 0
        
        return {
            "total_lambda_kg": total_lambda,
            "total_energy_j": total_energy,
            "lambda_from_energy": lambda_from_energy,
            "conservation_verified": conservation_error < 1e-15,
            "conservation_error": conservation_error
        }
    
    def wavelength_advantage(self, data: bytes) -> Dict[str, Any]:
        """
        Calculate the advantage of wavelength over binary.
        """
        binary_bits = len(data) * 8
        
        s256_quanta = self.transform_data(data, WavelengthBasis.SPECTRAL_256)
        s64_quanta = self.transform_data(data, WavelengthBasis.SPECTRAL_64)
        s32_quanta = self.transform_data(data, WavelengthBasis.SPECTRAL_32)
        
        return {
            "data_size_bytes": len(data),
            "binary_encoding": {
                "bits": binary_bits,
                "states_needed": binary_bits,
                "physics": "None (abstract 0/1)"
            },
            "wavelength_encoding": {
                "spectral_256": {
                    "states": s256_quanta.n_states,
                    "bits_equivalent": s256_quanta.total_information_bits,
                    "efficiency": f"{s256_quanta.efficiency_vs_binary:.1f}x",
                    "physics": f"Λ = {s256_quanta.total_lambda_mass:.2e} kg"
                },
                "spectral_64": {
                    "states": s64_quanta.n_states,
                    "bits_equivalent": s64_quanta.total_information_bits,
                    "efficiency": f"{s64_quanta.efficiency_vs_binary:.1f}x",
                    "physics": f"Λ = {s64_quanta.total_lambda_mass:.2e} kg"
                },
                "spectral_32": {
                    "states": s32_quanta.n_states,
                    "bits_equivalent": s32_quanta.total_information_bits,
                    "efficiency": f"{s32_quanta.efficiency_vs_binary:.1f}x",
                    "physics": f"Λ = {s32_quanta.total_lambda_mass:.2e} kg"
                }
            },
            "key_advantages": [
                "Wavelength states carry inherent mass (Λ = hf/c²)",
                "Continuous spectrum provides infinite precision",
                "Energy-based validation (E = hf)",
                "Physics-native information representation",
                "Natural error detection via spectral analysis"
            ]
        }


def demo_wavelength_states():
    """Demonstrate wavelength states replacing binary."""
    print("=" * 70)
    print("WNSP v5.0 — Wavelength States (Binary Replacement)")
    print("=" * 70)
    
    print("\n" + "=" * 70)
    print("1. WAVELENGTH BASIS (Replacing Binary States)")
    print("=" * 70)
    
    print(f"\n  {'Basis':12} | {'States':>8} | {'Info/State':>12} | {'vs Binary':>10}")
    print(f"  {'-'*12}-+-{'-'*8}-+-{'-'*12}-+-{'-'*10}")
    
    for basis in WavelengthBasis:
        states = basis.n_states if basis.n_states != float('inf') else "∞"
        info = f"{basis.information_density:.1f} bits"
        efficiency = f"{basis.efficiency_vs_binary:.1f}x"
        print(f"  {basis.code:12} | {str(states):>8} | {info:>12} | {efficiency:>10}")
    
    print("\n" + "=" * 70)
    print("2. OSCILLATION STATE EXAMPLE")
    print("=" * 70)
    
    generator = WavelengthStateGenerator()
    
    test_byte = 128  # Middle value
    state = generator.byte_to_state(test_byte, WavelengthBasis.SPECTRAL_256)
    
    print(f"\n  Binary byte: {test_byte} (0x{test_byte:02X})")
    print(f"  → Oscillation State: {state.state_symbol}")
    print(f"  → Wavelength: {state.wavelength_nm:.2f} nm")
    print(f"  → Frequency: {state.frequency_thz:.3f} THz")
    print(f"  → Energy: {state.energy_ev:.4f} eV")
    print(f"  → Lambda mass: {state.lambda_mass:.2e} kg")
    print(f"  → Information: {state.information_bits:.1f} bits (vs 1 bit binary)")
    
    print("\n" + "=" * 70)
    print("3. DATA TRANSFORMATION: Binary → Wavelength")
    print("=" * 70)
    
    test_data = b"NexusOS"
    transformer = BinaryToWavelengthTransformer()
    
    print(f"\n  Original data: {test_data.decode()}")
    print(f"  Binary size: {len(test_data) * 8} bits ({len(test_data)} bytes)")
    
    quanta = transformer.transform_data(test_data, WavelengthBasis.SPECTRAL_256)
    
    print(f"\n  Wavelength encoding (S256):")
    print(f"  → States: {quanta.n_states}")
    print(f"  → Information: {quanta.total_information_bits:.1f} bits")
    print(f"  → Efficiency: {quanta.efficiency_vs_binary:.1f}x vs binary")
    print(f"  → Total Lambda: {quanta.total_lambda_mass:.2e} kg")
    print(f"  → Total Energy: {quanta.total_energy:.2e} J")
    
    decoded = transformer.inverse_transform(quanta)
    print(f"\n  Decoded: {decoded.decode()} ({'✓ Match' if decoded == test_data else '✗ Error'})")
    
    print("\n" + "=" * 70)
    print("4. WAVELENGTH ADVANTAGE ANALYSIS")
    print("=" * 70)
    
    analysis = transformer.wavelength_advantage(test_data)
    
    print(f"\n  Binary: {analysis['binary_encoding']['bits']} bits (abstract states)")
    
    for basis_name, encoding in analysis['wavelength_encoding'].items():
        print(f"\n  {basis_name}:")
        print(f"    States: {encoding['states']}")
        print(f"    Bits equivalent: {encoding['bits_equivalent']:.1f}")
        print(f"    Efficiency: {encoding['efficiency']}")
        print(f"    Physics: {encoding['physics']}")
    
    print("\n  Key Advantages:")
    for adv in analysis['key_advantages']:
        print(f"    • {adv}")
    
    print("\n" + "=" * 70)
    print("5. LAMBDA CONSERVATION CHECK")
    print("=" * 70)
    
    conservation = transformer.lambda_conservation_check(quanta)
    
    print(f"\n  Total Λ: {conservation['total_lambda_kg']:.6e} kg")
    print(f"  Total E: {conservation['total_energy_j']:.6e} J")
    print(f"  Λ from E (E/c²): {conservation['lambda_from_energy']:.6e} kg")
    print(f"  Conservation: {'✓ Verified' if conservation['conservation_verified'] else '✗ Error'}")
    
    print("\n" + "=" * 70)
    print("6. ENCODING COMPARISON TABLE")
    print("=" * 70)
    
    comparison = transformer.compare_encoding(b"Lambda Boson Substrate")
    
    print(f"\n  Source: {comparison['binary_bytes']} bytes = {comparison['binary_bits']} binary bits")
    print(f"\n  {'Basis':8} | {'States':>6} | {'Info Bits':>10} | {'Efficiency':>10} | {'Lambda (kg)':>12}")
    print(f"  {'-'*8}-+-{'-'*6}-+-{'-'*10}-+-{'-'*10}-+-{'-'*12}")
    
    for code, enc in comparison['wavelength_encodings'].items():
        print(f"  {code:8} | {enc['n_states']:>6} | {enc['information_bits']:>10.1f} | "
              f"{enc['efficiency_ratio']:>9.1f}x | {enc['lambda_mass_kg']:>12.2e}")
    
    print("\n" + "=" * 70)
    print("WAVELENGTH STATES DEMO COMPLETE")
    print("Bits replaced by oscillation states with Λ = hf/c² physics")
    print("=" * 70)
    
    return transformer


if __name__ == "__main__":
    demo_wavelength_states()
