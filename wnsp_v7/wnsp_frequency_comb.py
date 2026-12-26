"""
WNSP v5.0 — Frequency Comb Module
==================================

100-Tooth Optical Frequency Comb for dense spectral encoding.

Based on Nobel Prize 2005 (Hall & Hänsch) optical frequency comb technology.

Specifications:
- 100 teeth per comb
- 100 GHz repetition rate (typical)
- Ultra-precise wavelength markers
- Each tooth = independent data channel
- Minimal crosstalk between teeth

Physics Foundation:
- Comb equation: f_n = f_offset + n × f_rep
- Lambda per tooth: Λ_n = h × f_n / c²
- Total channels: 100 teeth × 32 harmonics × 8 OAM = 25,600

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional
from enum import Enum

PLANCK_CONSTANT = 6.62607015e-34  # J·s
SPEED_OF_LIGHT = 299792458  # m/s


@dataclass
class CombTooth:
    """
    Single tooth in the frequency comb.
    
    Each tooth is an independent data channel with precise frequency.
    """
    index: int
    frequency: float  # Hz
    
    @property
    def frequency_thz(self) -> float:
        """Frequency in THz."""
        return self.frequency / 1e12
    
    @property
    def frequency_ghz(self) -> float:
        """Frequency in GHz."""
        return self.frequency / 1e9
    
    @property
    def wavelength(self) -> float:
        """Wavelength in meters."""
        return SPEED_OF_LIGHT / self.frequency
    
    @property
    def wavelength_nm(self) -> float:
        """Wavelength in nanometers."""
        return self.wavelength * 1e9
    
    @property
    def lambda_mass(self) -> float:
        """Lambda Boson mass Λ = hf/c²."""
        return (PLANCK_CONSTANT * self.frequency) / (SPEED_OF_LIGHT ** 2)
    
    @property
    def energy(self) -> float:
        """Photon energy E = hf."""
        return PLANCK_CONSTANT * self.frequency
    
    @property
    def tooth_id(self) -> str:
        """Tooth identifier."""
        return f"T{self.index:03d}"
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "tooth_id": self.tooth_id,
            "index": self.index,
            "frequency_thz": round(self.frequency_thz, 6),
            "wavelength_nm": round(self.wavelength_nm, 4),
            "lambda_mass_kg": self.lambda_mass,
            "energy_j": self.energy
        }


@dataclass
class FrequencyComb:
    """
    100-Tooth Optical Frequency Comb.
    
    Nobel Prize 2005 technology for ultra-precise frequency control.
    
    Configuration:
    - n_teeth: Number of teeth (default 100)
    - f_rep: Repetition rate in Hz (default 100 GHz)
    - f_offset: Carrier-envelope offset frequency
    - center_freq: Center frequency of the comb
    
    Equation: f_n = f_offset + n × f_rep
    """
    n_teeth: int = 100
    f_rep_hz: float = 100e9  # 100 GHz repetition rate
    f_offset_hz: float = 0.0  # Carrier-envelope offset
    center_freq_thz: float = 193.0  # ~1550nm telecom band
    
    def __post_init__(self):
        """Calculate derived values."""
        self._center_freq_hz = self.center_freq_thz * 1e12
        self._teeth: Optional[List[CombTooth]] = None
    
    @property
    def f_rep_ghz(self) -> float:
        """Repetition rate in GHz."""
        return self.f_rep_hz / 1e9
    
    @property
    def total_bandwidth_hz(self) -> float:
        """Total bandwidth covered by comb."""
        return self.n_teeth * self.f_rep_hz
    
    @property
    def total_bandwidth_thz(self) -> float:
        """Total bandwidth in THz."""
        return self.total_bandwidth_hz / 1e12
    
    @property
    def min_frequency(self) -> float:
        """Minimum frequency (first tooth) in Hz."""
        return self._center_freq_hz - (self.n_teeth // 2) * self.f_rep_hz
    
    @property
    def max_frequency(self) -> float:
        """Maximum frequency (last tooth) in Hz."""
        return self._center_freq_hz + (self.n_teeth // 2) * self.f_rep_hz
    
    @property
    def frequency_range_thz(self) -> Tuple[float, float]:
        """Frequency range in THz."""
        return (self.min_frequency / 1e12, self.max_frequency / 1e12)
    
    def tooth_frequency(self, n: int) -> float:
        """
        Calculate frequency for tooth n.
        
        f_n = f_offset + n × f_rep (relative to center)
        
        Args:
            n: Tooth index (0 to n_teeth-1)
        
        Returns:
            Frequency in Hz
        """
        offset_from_center = (n - self.n_teeth // 2) * self.f_rep_hz
        return self._center_freq_hz + self.f_offset_hz + offset_from_center
    
    def get_teeth(self) -> List[CombTooth]:
        """Generate all comb teeth."""
        if self._teeth is None:
            self._teeth = [
                CombTooth(index=i, frequency=self.tooth_frequency(i))
                for i in range(self.n_teeth)
            ]
        return self._teeth
    
    def get_tooth(self, index: int) -> Optional[CombTooth]:
        """Get specific tooth by index."""
        if 0 <= index < self.n_teeth:
            return CombTooth(index=index, frequency=self.tooth_frequency(index))
        return None
    
    @property
    def teeth(self) -> List[CombTooth]:
        """All comb teeth."""
        return self.get_teeth()
    
    @property
    def multiplier(self) -> int:
        """Capacity multiplier from comb."""
        return self.n_teeth
    
    def frequency_list_thz(self) -> List[float]:
        """Get list of all tooth frequencies in THz."""
        return [t.frequency_thz for t in self.teeth]
    
    def wavelength_list_nm(self) -> List[float]:
        """Get list of all tooth wavelengths in nm."""
        return [t.wavelength_nm for t in self.teeth]
    
    def lambda_mass_list(self) -> List[float]:
        """Get list of Lambda masses for all teeth."""
        return [t.lambda_mass for t in self.teeth]
    
    def total_lambda_mass(self) -> float:
        """Total Lambda mass across all teeth."""
        return sum(self.lambda_mass_list())
    
    def encode_data(self, data: bytes) -> List[Tuple[int, int]]:
        """
        Encode data across comb teeth.
        
        Simple encoding: 1 byte per tooth (up to 100 bytes).
        
        Args:
            data: Bytes to encode
        
        Returns:
            List of (tooth_index, byte_value) pairs
        """
        encoded = []
        for i, byte in enumerate(data[:self.n_teeth]):
            encoded.append((i, byte))
        return encoded
    
    def decode_data(self, encoded: List[Tuple[int, int]]) -> bytes:
        """
        Decode data from comb teeth.
        
        Args:
            encoded: List of (tooth_index, byte_value) pairs
        
        Returns:
            Decoded bytes
        """
        result = bytearray(max(idx for idx, _ in encoded) + 1 if encoded else 0)
        for idx, byte in encoded:
            result[idx] = byte
        return bytes(result)
    
    def analyze(self) -> Dict[str, Any]:
        """Complete frequency comb analysis."""
        teeth = self.teeth
        return {
            "module": "WNSP v5.0 Frequency Comb",
            "description": "100-tooth optical frequency comb",
            "n_teeth": self.n_teeth,
            "repetition_rate_ghz": self.f_rep_ghz,
            "center_freq_thz": self.center_freq_thz,
            "bandwidth_thz": self.total_bandwidth_thz,
            "frequency_range_thz": self.frequency_range_thz,
            "multiplier": f"{self.multiplier}x",
            "sample_teeth": [teeth[i].to_dict() for i in [0, 25, 50, 75, 99] if i < len(teeth)],
            "physics": {
                "comb_equation": "f_n = f_offset + n × f_rep",
                "nobel_prize": "2005 - John Hall & Theodor Hänsch",
                "principle": "Evenly-spaced optical frequency lines for precision measurement",
                "lambda_per_tooth": "Λ_n = h × f_n / c²"
            },
            "capacity": {
                "per_comb": f"{self.n_teeth} channels",
                "with_32_harmonics": f"{self.n_teeth * 32} channels",
                "with_8_oam": f"{self.n_teeth * 32 * 8} channels",
                "formula": "100 teeth × 32 harmonics × 8 OAM = 25,600"
            }
        }


@dataclass
class CombManager:
    """
    Manager for multiple frequency combs across bands.
    
    Provides coordination of combs across the full spectrum.
    """
    default_n_teeth: int = 100
    default_f_rep_ghz: float = 100.0
    
    def create_comb(self, center_freq_thz: float) -> FrequencyComb:
        """Create a frequency comb at specified center frequency."""
        return FrequencyComb(
            n_teeth=self.default_n_teeth,
            f_rep_hz=self.default_f_rep_ghz * 1e9,
            center_freq_thz=center_freq_thz
        )
    
    def create_telecom_comb(self) -> FrequencyComb:
        """Create comb centered at telecom C-band (~1550nm, 193 THz)."""
        return self.create_comb(193.0)
    
    def create_visible_comb(self) -> FrequencyComb:
        """Create comb centered at visible (~550nm, 545 THz)."""
        return self.create_comb(545.0)
    
    def summary(self) -> Dict[str, Any]:
        """Get manager summary."""
        return {
            "manager": "WNSP v5.0 Comb Manager",
            "default_teeth": self.default_n_teeth,
            "default_rep_rate_ghz": self.default_f_rep_ghz,
            "available_presets": ["telecom_comb (193 THz)", "visible_comb (545 THz)"]
        }


def demo_frequency_comb():
    """Demonstrate frequency comb module."""
    print("=" * 60)
    print("WNSP v5.0 Frequency Comb Demo")
    print("=" * 60)
    
    comb = FrequencyComb()
    analysis = comb.analyze()
    
    print(f"\nModule: {analysis['module']}")
    print(f"Description: {analysis['description']}")
    print(f"\nTeeth: {analysis['n_teeth']}")
    print(f"Rep rate: {analysis['repetition_rate_ghz']} GHz")
    print(f"Center: {analysis['center_freq_thz']} THz")
    print(f"Bandwidth: {analysis['bandwidth_thz']} THz")
    print(f"Range: {analysis['frequency_range_thz'][0]:.2f} - {analysis['frequency_range_thz'][1]:.2f} THz")
    print(f"Multiplier: {analysis['multiplier']}")
    
    print("\n" + "-" * 60)
    print("Sample Teeth:")
    print("-" * 60)
    for tooth in analysis['sample_teeth']:
        print(f"  {tooth['tooth_id']}: {tooth['frequency_thz']:.3f} THz | "
              f"{tooth['wavelength_nm']:.2f} nm")
    
    print("\n" + "-" * 60)
    print("Physics:")
    print("-" * 60)
    for key, value in analysis['physics'].items():
        print(f"  {key}: {value}")
    
    print("\n" + "-" * 60)
    print("Capacity:")
    print("-" * 60)
    for key, value in analysis['capacity'].items():
        print(f"  {key}: {value}")
    
    print("\n" + "-" * 60)
    print("Encode/Decode Test:")
    print("-" * 60)
    test_data = b"NexusOS v5.0"
    encoded = comb.encode_data(test_data)
    decoded = comb.decode_data(encoded)
    print(f"  Original: {test_data}")
    print(f"  Encoded: {len(encoded)} teeth used")
    print(f"  Decoded: {decoded}")
    print(f"  Match: {'✓' if decoded == test_data else '✗'}")
    
    print("\n" + "=" * 60)
    print("Frequency Comb Demo Complete")
    print("=" * 60)
    
    return analysis


if __name__ == "__main__":
    demo_frequency_comb()
