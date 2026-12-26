"""
WNSP v5.0 — Extended Bands Module
==================================

7 Authority Bands × 32 Harmonics = 224 channels per OAM mode

Authority Bands (NexusOS governance levels):
- NANO   (380-450nm) - Violet-Blue
- MICRO  (450-495nm) - Blue-Cyan
- MILLI  (495-570nm) - Cyan-Green-Yellow
- BASE   (570-590nm) - Yellow (reference)
- KILO   (590-620nm) - Yellow-Orange
- MEGA   (620-700nm) - Orange-Red
- GIGA   (700-780nm) - Red-Near IR

Physics Foundation:
- Harmonics: f_n = n × f_fundamental
- Lambda scaling: Λ_n = n × (hf₁/c²)
- Each harmonic carries independent data

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional
from enum import Enum

PLANCK_CONSTANT = 6.62607015e-34  # J·s
SPEED_OF_LIGHT = 299792458  # m/s


class AuthorityBand(Enum):
    """
    7 NexusOS Authority Bands for governance-weighted wavelength allocation.
    
    Each band maps to a governance authority level and wavelength range.
    All bands support 32 harmonics for maximum capacity.
    """
    NANO = ("NANO", 380e-9, 450e-9, 32, 1.0, "Violet-Blue", "Nano-scale governance")
    MICRO = ("MICRO", 450e-9, 495e-9, 32, 1.0, "Blue-Cyan", "Micro-scale governance")
    MILLI = ("MILLI", 495e-9, 570e-9, 32, 0.98, "Cyan-Green-Yellow", "Milli-scale governance")
    BASE = ("BASE", 570e-9, 590e-9, 32, 1.0, "Yellow", "Base reference level")
    KILO = ("KILO", 590e-9, 620e-9, 32, 0.97, "Yellow-Orange", "Kilo-scale governance")
    MEGA = ("MEGA", 620e-9, 700e-9, 32, 0.95, "Orange-Red", "Mega-scale governance")
    GIGA = ("GIGA", 700e-9, 780e-9, 32, 0.92, "Red-Near IR", "Giga-scale governance")
    
    def __init__(self, code: str, min_wavelength: float, max_wavelength: float,
                 max_harmonics: int, efficiency: float, color: str, description: str):
        self.code = code
        self.min_wavelength = min_wavelength
        self.max_wavelength = max_wavelength
        self.max_harmonics = max_harmonics
        self.band_efficiency = efficiency
        self.color = color
        self._description = description
    
    @property
    def center_wavelength(self) -> float:
        """Center wavelength in meters."""
        return (self.min_wavelength + self.max_wavelength) / 2
    
    @property
    def center_wavelength_nm(self) -> float:
        """Center wavelength in nanometers."""
        return self.center_wavelength * 1e9
    
    @property
    def center_frequency(self) -> float:
        """Center frequency in Hz (f = c/λ)."""
        return SPEED_OF_LIGHT / self.center_wavelength
    
    @property
    def center_frequency_thz(self) -> float:
        """Center frequency in THz."""
        return self.center_frequency / 1e12
    
    @property
    def bandwidth_nm(self) -> float:
        """Bandwidth in nanometers."""
        return (self.max_wavelength - self.min_wavelength) * 1e9
    
    @property
    def frequency_range(self) -> Tuple[float, float]:
        """Frequency range in Hz (low, high)."""
        return (
            SPEED_OF_LIGHT / self.max_wavelength,
            SPEED_OF_LIGHT / self.min_wavelength
        )
    
    @property
    def description(self) -> str:
        return self._description
    
    def harmonic_frequency(self, n: int) -> float:
        """
        Calculate nth harmonic frequency.
        
        f_n = n × f_fundamental
        
        Args:
            n: Harmonic number (1 = fundamental)
        
        Returns:
            Frequency in Hz
        """
        return n * self.center_frequency
    
    def harmonic_lambda_mass(self, n: int) -> float:
        """
        Calculate Lambda mass for nth harmonic.
        
        Λ_n = n × (hf₁/c²)
        
        Args:
            n: Harmonic number (1 = fundamental)
        
        Returns:
            Lambda mass in kg
        """
        f_n = self.harmonic_frequency(n)
        return (PLANCK_CONSTANT * f_n) / (SPEED_OF_LIGHT ** 2)
    
    def all_harmonic_frequencies(self) -> List[float]:
        """Get all harmonic frequencies for this band."""
        return [self.harmonic_frequency(n) for n in range(1, self.max_harmonics + 1)]


@dataclass
class HarmonicChannel:
    """
    Single harmonic channel within a band.
    
    Represents one data channel at a specific harmonic of the band's
    fundamental frequency.
    """
    band: AuthorityBand
    harmonic_number: int
    
    @property
    def frequency(self) -> float:
        """Channel frequency in Hz."""
        return self.band.harmonic_frequency(self.harmonic_number)
    
    @property
    def frequency_thz(self) -> float:
        """Channel frequency in THz."""
        return self.frequency / 1e12
    
    @property
    def wavelength(self) -> float:
        """Channel wavelength in meters."""
        return SPEED_OF_LIGHT / self.frequency
    
    @property
    def wavelength_nm(self) -> float:
        """Channel wavelength in nanometers."""
        return self.wavelength * 1e9
    
    @property
    def lambda_mass(self) -> float:
        """Lambda Boson mass for this channel."""
        return self.band.harmonic_lambda_mass(self.harmonic_number)
    
    @property
    def energy(self) -> float:
        """Photon energy E = hf in Joules."""
        return PLANCK_CONSTANT * self.frequency
    
    @property
    def channel_id(self) -> str:
        """Unique channel identifier."""
        return f"{self.band.code}-H{self.harmonic_number}"
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary representation."""
        return {
            "channel_id": self.channel_id,
            "band": self.band.code,
            "harmonic": self.harmonic_number,
            "frequency_thz": round(self.frequency_thz, 3),
            "wavelength_nm": round(self.wavelength_nm, 3),
            "lambda_mass_kg": self.lambda_mass,
            "energy_j": self.energy
        }


@dataclass
class ExtendedBandManager:
    """
    Manager for 7 Authority Bands × 32 Harmonics.
    
    Provides 224 channels per OAM mode through harmonic multiplexing.
    
    Total channels per OAM mode:
    - 7 bands × 32 harmonics = 224 channels
    
    With 8 OAM modes:
    - 224 × 8 = 1,792 channels
    
    With 100-tooth frequency comb:
    - 1,792 × 100 = 179,200 raw channels
    - Practical: 25,600 (100 × 32 × 8) optimized channels
    """
    harmonics_per_band: int = 32
    
    @property
    def all_bands(self) -> List[AuthorityBand]:
        """List of all 7 authority bands."""
        return list(AuthorityBand)
    
    @property
    def n_bands(self) -> int:
        """Number of authority bands."""
        return len(self.all_bands)
    
    @property
    def total_harmonics(self) -> int:
        """Total harmonics across all bands."""
        return self.n_bands * self.harmonics_per_band
    
    @property
    def channels_per_oam(self) -> int:
        """Channels per OAM mode (7 × 32 = 224)."""
        return self.total_harmonics
    
    @property
    def multiplier(self) -> int:
        """Capacity multiplier from harmonics."""
        return self.harmonics_per_band
    
    def get_band(self, code: str) -> Optional[AuthorityBand]:
        """Get band by code."""
        for band in self.all_bands:
            if band.code == code:
                return band
        return None
    
    def get_channel(self, band_code: str, harmonic: int) -> Optional[HarmonicChannel]:
        """Get specific channel by band and harmonic."""
        band = self.get_band(band_code)
        if band and 1 <= harmonic <= band.max_harmonics:
            return HarmonicChannel(band=band, harmonic_number=harmonic)
        return None
    
    def all_channels(self) -> List[HarmonicChannel]:
        """Generate all 224 harmonic channels."""
        channels = []
        for band in self.all_bands:
            for h in range(1, band.max_harmonics + 1):
                channels.append(HarmonicChannel(band=band, harmonic_number=h))
        return channels
    
    def band_summary(self) -> List[Dict[str, Any]]:
        """Get summary of all bands."""
        return [
            {
                "band": band.code,
                "color": band.color,
                "wavelength_range_nm": f"{band.min_wavelength*1e9:.0f}-{band.max_wavelength*1e9:.0f}",
                "center_freq_thz": round(band.center_frequency_thz, 1),
                "harmonics": band.max_harmonics,
                "efficiency": band.band_efficiency,
                "description": band.description
            }
            for band in self.all_bands
        ]
    
    def frequency_map(self) -> Dict[str, List[float]]:
        """Get frequency map for all bands and harmonics."""
        return {
            band.code: [band.harmonic_frequency(h) / 1e12 for h in range(1, band.max_harmonics + 1)]
            for band in self.all_bands
        }
    
    def lambda_mass_spectrum(self) -> Dict[str, List[float]]:
        """Get Lambda mass spectrum for all channels."""
        return {
            band.code: [band.harmonic_lambda_mass(h) for h in range(1, band.max_harmonics + 1)]
            for band in self.all_bands
        }
    
    def analyze(self) -> Dict[str, Any]:
        """Complete extended bands analysis."""
        return {
            "module": "WNSP v5.0 Extended Bands",
            "description": "7 Authority Bands × 32 Harmonics multiplexing",
            "n_bands": self.n_bands,
            "harmonics_per_band": self.harmonics_per_band,
            "total_channels": self.total_harmonics,
            "multiplier": f"{self.multiplier}x",
            "bands": self.band_summary(),
            "physics": {
                "harmonic_equation": "f_n = n × f_fundamental",
                "lambda_scaling": "Λ_n = n × (hf₁/c²)",
                "principle": "Harmonic overtones carry independent data streams"
            },
            "capacity": {
                "per_oam_mode": f"{self.channels_per_oam} channels",
                "with_8_oam": f"{self.channels_per_oam * 8} channels",
                "formula": "7 bands × 32 harmonics = 224 per OAM mode"
            }
        }


def demo_extended_bands():
    """Demonstrate extended bands module."""
    print("=" * 60)
    print("WNSP v5.0 Extended Bands Demo")
    print("=" * 60)
    
    manager = ExtendedBandManager()
    analysis = manager.analyze()
    
    print(f"\nModule: {analysis['module']}")
    print(f"Description: {analysis['description']}")
    print(f"\nBands: {analysis['n_bands']}")
    print(f"Harmonics per band: {analysis['harmonics_per_band']}")
    print(f"Total channels: {analysis['total_channels']}")
    print(f"Multiplier: {analysis['multiplier']}")
    
    print("\n" + "-" * 60)
    print("Authority Bands:")
    print("-" * 60)
    
    for band_info in analysis['bands']:
        print(f"  {band_info['band']:6} | {band_info['color']:18} | "
              f"{band_info['wavelength_range_nm']} nm | "
              f"{band_info['harmonics']} harmonics")
    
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
    print("Sample Channels (first 5 per band):")
    print("-" * 60)
    
    channels = manager.all_channels()
    for band in manager.all_bands:
        band_channels = [c for c in channels if c.band == band][:5]
        freqs = [f"{c.frequency_thz:.1f}" for c in band_channels]
        print(f"  {band.code}: {', '.join(freqs)} THz (H1-H5)")
    
    print("\n" + "=" * 60)
    print("Extended Bands Demo Complete")
    print("=" * 60)
    
    return analysis


if __name__ == "__main__":
    demo_extended_bands()
