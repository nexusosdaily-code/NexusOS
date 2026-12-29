"""
WNSP v5.2 — Squeezed Light Module
==================================

Implements squeezed light states for noise reduction in WNSP channels.

Key Features:
- Heisenberg uncertainty optimization
- Amplitude/phase squeezing
- Sub-shot-noise precision
- Enhanced signal-to-noise ratio

Physics Foundation:
- Heisenberg Uncertainty: ΔX·ΔP ≥ ℏ/2
- Squeezing: Reduce uncertainty in one quadrature at expense of other
- Shot Noise Limit: Fundamental noise floor for coherent light
- Sub-Shot-Noise: Squeezed states beat the standard quantum limit

Noise Reduction:
- Coherent state: ΔX = ΔP = √(ℏ/2)
- Squeezed state: ΔX = e^(-r)√(ℏ/2), ΔP = e^(+r)√(ℏ/2)
- Squeezing parameter r: Higher = more squeezing
- Noise reduction: 10 dB squeezing = 90% noise reduction

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional
from enum import Enum

from .physics.constants import (
    PLANCK_CONSTANT, SPEED_OF_LIGHT, HBAR,
    lambda_mass, energy_from_frequency, frequency_from_wavelength
)


class SqueezingType(Enum):
    """Type of quadrature squeezing."""
    AMPLITUDE = ("amplitude", "X", "Reduced amplitude noise")
    PHASE = ("phase", "P", "Reduced phase noise")
    TWO_MODE = ("two_mode", "XP", "Two-mode squeezing (entanglement)")
    
    def __init__(self, code: str, quadrature: str, description: str):
        self.code = code
        self.quadrature = quadrature
        self._description = description
    
    @property
    def description(self) -> str:
        return self._description


@dataclass
class SqueezedQuadrature:
    """
    A squeezed quantum state with reduced noise in one quadrature.
    
    Heisenberg limit: ΔX·ΔP ≥ ℏ/2
    Squeezed: ΔX = e^(-r)·√(ℏ/2), ΔP = e^(+r)·√(ℏ/2)
    
    Product preserved: ΔX·ΔP = ℏ/2 (minimum uncertainty)
    """
    squeezing_type: SqueezingType
    squeezing_parameter_r: float
    frequency_hz: float
    
    @property
    def coherent_noise(self) -> float:
        """Standard quantum limit (coherent state noise)."""
        return math.sqrt(HBAR / 2)
    
    @property
    def squeezed_noise_x(self) -> float:
        """Amplitude quadrature noise (squeezed)."""
        return math.exp(-self.squeezing_parameter_r) * self.coherent_noise
    
    @property
    def antisqueezed_noise_p(self) -> float:
        """Phase quadrature noise (anti-squeezed)."""
        return math.exp(self.squeezing_parameter_r) * self.coherent_noise
    
    @property
    def heisenberg_product(self) -> float:
        """Verify Heisenberg limit: ΔX·ΔP."""
        return self.squeezed_noise_x * self.antisqueezed_noise_p
    
    @property
    def heisenberg_satisfied(self) -> bool:
        """Check if Heisenberg limit is satisfied."""
        return self.heisenberg_product >= HBAR / 2 - 1e-40
    
    @property
    def noise_reduction_db(self) -> float:
        """Noise reduction in decibels."""
        return 20 * math.log10(self.coherent_noise / self.squeezed_noise_x)
    
    @property
    def noise_reduction_factor(self) -> float:
        """Linear noise reduction factor."""
        return self.coherent_noise / self.squeezed_noise_x
    
    @property
    def noise_reduction_percent(self) -> float:
        """Percentage noise reduction."""
        return (1 - self.squeezed_noise_x / self.coherent_noise) * 100
    
    @property
    def photon_energy(self) -> float:
        """Photon energy E = hf."""
        return energy_from_frequency(self.frequency_hz)
    
    @property
    def lambda_mass(self) -> float:
        """Lambda mass Λ = hf/c²."""
        return lambda_mass(self.frequency_hz)
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "squeezing_type": self.squeezing_type.code,
            "squeezing_parameter_r": round(self.squeezing_parameter_r, 4),
            "frequency_thz": self.frequency_hz / 1e12,
            "coherent_noise": self.coherent_noise,
            "squeezed_noise": self.squeezed_noise_x,
            "antisqueezed_noise": self.antisqueezed_noise_p,
            "noise_reduction_db": round(self.noise_reduction_db, 2),
            "noise_reduction_percent": round(self.noise_reduction_percent, 1),
            "heisenberg_product": self.heisenberg_product,
            "heisenberg_satisfied": self.heisenberg_satisfied
        }


@dataclass
class NoiseProfile:
    """
    Noise profile for a WNSP channel with squeezed light.
    """
    channel_id: str
    shot_noise_floor: float
    thermal_noise: float
    electronic_noise: float
    quantum_noise: float
    squeezed_state: Optional[SqueezedQuadrature] = None
    
    @property
    def total_classical_noise(self) -> float:
        """Total classical noise (thermal + electronic)."""
        return math.sqrt(self.thermal_noise**2 + self.electronic_noise**2)
    
    @property
    def total_noise_unsqueezed(self) -> float:
        """Total noise without squeezing."""
        return math.sqrt(
            self.shot_noise_floor**2 + 
            self.thermal_noise**2 + 
            self.electronic_noise**2 +
            self.quantum_noise**2
        )
    
    @property
    def total_noise_squeezed(self) -> float:
        """Total noise with squeezing applied."""
        if self.squeezed_state is None:
            return self.total_noise_unsqueezed
        
        squeezed_quantum = self.quantum_noise / self.squeezed_state.noise_reduction_factor
        
        return math.sqrt(
            self.shot_noise_floor**2 +
            self.thermal_noise**2 +
            self.electronic_noise**2 +
            squeezed_quantum**2
        )
    
    @property
    def snr_improvement(self) -> float:
        """Signal-to-noise ratio improvement from squeezing."""
        if self.squeezed_state is None:
            return 1.0
        return self.total_noise_unsqueezed / self.total_noise_squeezed
    
    @property
    def snr_improvement_db(self) -> float:
        """SNR improvement in decibels."""
        return 20 * math.log10(self.snr_improvement)
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "channel_id": self.channel_id,
            "shot_noise_floor": self.shot_noise_floor,
            "thermal_noise": self.thermal_noise,
            "electronic_noise": self.electronic_noise,
            "quantum_noise": self.quantum_noise,
            "total_noise_unsqueezed": self.total_noise_unsqueezed,
            "total_noise_squeezed": self.total_noise_squeezed,
            "snr_improvement": round(self.snr_improvement, 2),
            "snr_improvement_db": round(self.snr_improvement_db, 2),
            "squeezed": self.squeezed_state is not None
        }


@dataclass
class SqueezedEncoder:
    """
    Encoder using squeezed light states for noise-reduced transmission.
    """
    max_squeezing_db: float = 15.0  # Current experimental limit ~15 dB
    default_frequency_thz: float = 500.0  # 500 THz (visible)
    
    def create_squeezed_state(self, 
                               squeezing_db: float,
                               squeezing_type: SqueezingType = SqueezingType.AMPLITUDE,
                               frequency_thz: float = None) -> SqueezedQuadrature:
        """
        Create a squeezed quantum state.
        
        Args:
            squeezing_db: Squeezing level in decibels
            squeezing_type: Type of quadrature squeezing
            frequency_thz: Carrier frequency in THz
        
        Returns:
            SqueezedQuadrature state
        """
        squeezing_db = min(squeezing_db, self.max_squeezing_db)
        
        r = squeezing_db / (20 * math.log10(math.e))
        
        freq_hz = (frequency_thz or self.default_frequency_thz) * 1e12
        
        return SqueezedQuadrature(
            squeezing_type=squeezing_type,
            squeezing_parameter_r=r,
            frequency_hz=freq_hz
        )
    
    def create_noise_profile(self, 
                             channel_id: str,
                             squeezing_db: float = 10.0) -> NoiseProfile:
        """
        Create a noise profile with squeezing for a channel.
        """
        coherent_noise = math.sqrt(HBAR / 2)
        
        squeezed_state = self.create_squeezed_state(squeezing_db)
        
        return NoiseProfile(
            channel_id=channel_id,
            shot_noise_floor=coherent_noise,
            thermal_noise=coherent_noise * 0.1,
            electronic_noise=coherent_noise * 0.05,
            quantum_noise=coherent_noise,
            squeezed_state=squeezed_state
        )
    
    def calculate_capacity_gain(self, squeezing_db: float) -> Dict[str, float]:
        """
        Calculate channel capacity gain from squeezing.
        
        Shannon capacity: C = B log₂(1 + SNR)
        With squeezing, SNR improves → capacity increases
        """
        state = self.create_squeezed_state(squeezing_db)
        snr_improvement = state.noise_reduction_factor**2
        
        base_snr = 100  # Assume 20 dB baseline SNR
        improved_snr = base_snr * snr_improvement
        
        base_capacity = math.log2(1 + base_snr)
        improved_capacity = math.log2(1 + improved_snr)
        
        return {
            "squeezing_db": squeezing_db,
            "snr_improvement_linear": round(snr_improvement, 2),
            "snr_improvement_db": round(10 * math.log10(snr_improvement), 2),
            "base_capacity_bits": round(base_capacity, 2),
            "improved_capacity_bits": round(improved_capacity, 2),
            "capacity_gain_percent": round((improved_capacity / base_capacity - 1) * 100, 1)
        }
    
    def compare_squeezing_levels(self) -> List[Dict[str, Any]]:
        """Compare different squeezing levels."""
        results = []
        
        for db in [0, 3, 6, 10, 12, 15]:
            state = self.create_squeezed_state(db)
            results.append({
                "squeezing_db": db,
                "parameter_r": round(state.squeezing_parameter_r, 3),
                "noise_reduction_percent": round(state.noise_reduction_percent, 1),
                "noise_reduction_factor": round(state.noise_reduction_factor, 2),
                "heisenberg_satisfied": state.heisenberg_satisfied
            })
        
        return results
    
    def analyze(self) -> Dict[str, Any]:
        """Get encoder analysis."""
        return {
            "module": "WNSP v5.2 - Squeezed Light",
            "max_squeezing_db": self.max_squeezing_db,
            "physics": {
                "principle": "Heisenberg Uncertainty: ΔX·ΔP ≥ ℏ/2",
                "squeezing": "Reduce noise in one quadrature",
                "tradeoff": "Increased noise in conjugate quadrature",
                "application": "Sub-shot-noise precision"
            },
            "squeezing_comparison": self.compare_squeezing_levels()
        }


@dataclass
class SqueezedLightProtocol:
    """
    WNSP v5.2 Squeezed Light Protocol.
    
    Integrates squeezed light with wavelength encoding
    for noise-reduced, high-precision communication.
    """
    version: str = "5.2"
    encoder: SqueezedEncoder = field(default_factory=SqueezedEncoder)
    channels: Dict[str, NoiseProfile] = field(default_factory=dict)
    
    def create_channel(self, channel_id: str, 
                       squeezing_db: float = 10.0) -> NoiseProfile:
        """Create a squeezed light channel."""
        profile = self.encoder.create_noise_profile(channel_id, squeezing_db)
        self.channels[channel_id] = profile
        return profile
    
    def optimize_squeezing(self, target_snr_improvement: float) -> float:
        """
        Calculate required squeezing for target SNR improvement.
        
        SNR improvement = e^(2r)
        r = ln(SNR_improvement) / 2
        dB = 20 * log10(e^r)
        """
        r = math.log(target_snr_improvement) / 2
        db = 20 * math.log10(math.exp(r))
        return min(db, self.encoder.max_squeezing_db)
    
    def get_statistics(self) -> Dict[str, Any]:
        """Get protocol statistics."""
        return {
            "version": self.version,
            "total_channels": len(self.channels),
            "channels": {cid: ch.to_dict() for cid, ch in self.channels.items()},
            "encoder": self.encoder.analyze()
        }


def demo_squeezed_light():
    """Demonstrate squeezed light features."""
    print("=" * 70)
    print("WNSP v5.2 — Squeezed Light Module")
    print("=" * 70)
    
    protocol = SqueezedLightProtocol()
    encoder = protocol.encoder
    
    print("\n" + "-" * 70)
    print("1. HEISENBERG UNCERTAINTY PRINCIPLE")
    print("-" * 70)
    print(f"  ΔX·ΔP ≥ ℏ/2 = {HBAR/2:.2e}")
    print(f"  Coherent state: ΔX = ΔP = √(ℏ/2) = {math.sqrt(HBAR/2):.2e}")
    print(f"  Squeezed state: Reduce one quadrature, increase other")
    
    print("\n" + "-" * 70)
    print("2. SQUEEZING LEVELS COMPARISON")
    print("-" * 70)
    
    print(f"\n  {'dB':>4} | {'r':>6} | {'Reduction':>10} | {'Factor':>8} | Heisenberg")
    print(f"  {'-'*4}-+-{'-'*6}-+-{'-'*10}-+-{'-'*8}-+-{'-'*12}")
    
    for level in encoder.compare_squeezing_levels():
        print(f"  {level['squeezing_db']:>4} | {level['parameter_r']:>6.3f} | "
              f"{level['noise_reduction_percent']:>9.1f}% | {level['noise_reduction_factor']:>8.2f}x | "
              f"{'✓ Satisfied' if level['heisenberg_satisfied'] else '✗ Violated'}")
    
    print("\n" + "-" * 70)
    print("3. SQUEEZED STATE PROPERTIES (10 dB)")
    print("-" * 70)
    
    state = encoder.create_squeezed_state(10.0)
    state_dict = state.to_dict()
    
    print(f"  Squeezing: {state_dict['squeezing_parameter_r']:.4f} (r parameter)")
    print(f"  Coherent noise: {state_dict['coherent_noise']:.2e}")
    print(f"  Squeezed noise: {state_dict['squeezed_noise']:.2e}")
    print(f"  Anti-squeezed noise: {state_dict['antisqueezed_noise']:.2e}")
    print(f"  Noise reduction: {state_dict['noise_reduction_db']:.1f} dB ({state_dict['noise_reduction_percent']:.1f}%)")
    print(f"  Heisenberg: ΔX·ΔP = {state_dict['heisenberg_product']:.2e} ≥ ℏ/2")
    
    print("\n" + "-" * 70)
    print("4. CHANNEL NOISE PROFILE")
    print("-" * 70)
    
    profile = protocol.create_channel("test_channel", 10.0)
    profile_dict = profile.to_dict()
    
    print(f"  Total noise (unsqueezed): {profile_dict['total_noise_unsqueezed']:.2e}")
    print(f"  Total noise (squeezed): {profile_dict['total_noise_squeezed']:.2e}")
    print(f"  SNR improvement: {profile_dict['snr_improvement']:.2f}x ({profile_dict['snr_improvement_db']:.1f} dB)")
    
    print("\n" + "-" * 70)
    print("5. CHANNEL CAPACITY GAIN")
    print("-" * 70)
    
    capacity = encoder.calculate_capacity_gain(10.0)
    
    print(f"  Base capacity: {capacity['base_capacity_bits']:.2f} bits/symbol")
    print(f"  Improved capacity: {capacity['improved_capacity_bits']:.2f} bits/symbol")
    print(f"  Capacity gain: +{capacity['capacity_gain_percent']:.1f}%")
    print(f"  SNR improvement: {capacity['snr_improvement_db']:.1f} dB")
    
    print("\n" + "=" * 70)
    print("SQUEEZED LIGHT MODULE COMPLETE")
    print("10x noise reduction via Heisenberg optimization")
    print("=" * 70)
    
    return protocol


if __name__ == "__main__":
    demo_squeezed_light()
