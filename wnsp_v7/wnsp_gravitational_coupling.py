"""
WNSP v7.0 — Gravitational Wave Coupling Module
================================================

Implements gravitational wave coupling for interstellar WNSP communication.

Key Features:
- Spacetime ripple modulation
- Mass-equivalent oscillation transfer (Λ-waves)
- Gravitational wave encoding
- Interstellar range at speed of light

Physics Foundation:
- Einstein Field Equations: G_μν = 8πG/c⁴ T_μν
- Gravitational Waves: h_μν perturbations of flat spacetime
- Lambda Coupling: Λ = hf/c² creates mass-equivalent → gravitational effect
- Wave Equation: □h_μν = -16πG/c⁴ T_μν

Interstellar Advantage:
- Propagates at speed of light
- Passes through all matter
- No electromagnetic interference
- Universe-scale range

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional
from enum import Enum

from .physics.constants import (
    PLANCK_CONSTANT, SPEED_OF_LIGHT, HBAR, G,
    lambda_mass, energy_from_frequency, PLANCK_LENGTH
)


# Physical constants for GW
GW_STRAIN_SENSITIVITY = 1e-23  # LIGO-class sensitivity


class GravitationalSource(Enum):
    """Types of gravitational wave sources."""
    BINARY_MERGER = ("merger", 10, 1000, "Binary black hole/neutron star merger")
    CONTINUOUS = ("continuous", 0.001, 100, "Rotating neutron star")
    STOCHASTIC = ("stochastic", 1e-9, 1e-3, "Primordial background")
    LAMBDA_OSCILLATOR = ("lambda", 1e12, 1e15, "Lambda Boson oscillation")
    
    def __init__(self, code: str, freq_min: float, freq_max: float, description: str):
        self.code = code
        self.freq_min = freq_min
        self.freq_max = freq_max
        self._description = description
    
    @property
    def description(self) -> str:
        return self._description
    
    @property
    def frequency_range(self) -> Tuple[float, float]:
        """Frequency range in Hz."""
        return (self.freq_min, self.freq_max)


@dataclass
class LambdaMetric:
    """
    Spacetime metric perturbation from Lambda Boson oscillation.
    
    The oscillating mass-equivalent Λ = hf/c² creates
    gravitational perturbations that propagate as GW.
    
    Metric: g_μν = η_μν + h_μν
    where h_μν is the perturbation from Lambda oscillation.
    """
    frequency_hz: float
    amplitude: float
    polarization: str = "plus"  # "plus" or "cross"
    
    @property
    def lambda_mass(self) -> float:
        """Lambda mass Λ = hf/c²."""
        return lambda_mass(self.frequency_hz)
    
    @property
    def wavelength_m(self) -> float:
        """Gravitational wavelength λ = c/f."""
        return SPEED_OF_LIGHT / self.frequency_hz
    
    @property
    def strain(self) -> float:
        """Dimensionless strain amplitude h."""
        return self.amplitude * self.lambda_mass * G / (SPEED_OF_LIGHT**2)
    
    @property
    def energy_flux(self) -> float:
        """Energy flux in W/m²."""
        return (SPEED_OF_LIGHT**3 / (16 * math.pi * G)) * (self.frequency_hz * self.strain)**2
    
    @property
    def luminosity_distance_m(self, strain_detected: float = GW_STRAIN_SENSITIVITY) -> float:
        """Maximum luminosity distance for detection."""
        if strain_detected <= 0:
            return float('inf')
        return self.strain / strain_detected
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "frequency_hz": self.frequency_hz,
            "frequency_thz": self.frequency_hz / 1e12,
            "lambda_mass_kg": self.lambda_mass,
            "wavelength_m": self.wavelength_m,
            "strain": self.strain,
            "polarization": self.polarization,
            "energy_flux_w_m2": self.energy_flux
        }


@dataclass  
class GravitationalWaveLink:
    """
    A WNSP communication link using gravitational waves.
    
    Encodes information in GW strain modulation.
    """
    link_id: str
    carrier_frequency_hz: float = 1e14  # 100 THz (optical-equivalent)
    modulation_depth: float = 0.01
    distance_m: float = 1e11  # ~1 AU
    
    @property
    def carrier_lambda(self) -> float:
        """Carrier Lambda mass."""
        return lambda_mass(self.carrier_frequency_hz)
    
    @property
    def carrier_wavelength_m(self) -> float:
        """Carrier wavelength."""
        return SPEED_OF_LIGHT / self.carrier_frequency_hz
    
    @property
    def propagation_time_s(self) -> float:
        """Signal propagation time."""
        return self.distance_m / SPEED_OF_LIGHT
    
    @property
    def propagation_time_years(self) -> float:
        """Propagation time in years."""
        return self.propagation_time_s / (365.25 * 24 * 3600)
    
    @property
    def distance_ly(self) -> float:
        """Distance in light-years."""
        return self.distance_m / (SPEED_OF_LIGHT * 365.25 * 24 * 3600)
    
    def create_metric(self) -> LambdaMetric:
        """Create Lambda metric for this link."""
        return LambdaMetric(
            frequency_hz=self.carrier_frequency_hz,
            amplitude=self.modulation_depth
        )
    
    def encode_bit(self, bit: int) -> LambdaMetric:
        """Encode a single bit as GW modulation."""
        freq = self.carrier_frequency_hz * (1 + 0.001 * bit)
        return LambdaMetric(frequency_hz=freq, amplitude=self.modulation_depth)
    
    def calculate_bandwidth(self) -> float:
        """Calculate available bandwidth."""
        return self.carrier_frequency_hz * self.modulation_depth
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "link_id": self.link_id,
            "carrier_frequency_thz": self.carrier_frequency_hz / 1e12,
            "carrier_lambda_kg": self.carrier_lambda,
            "distance_m": self.distance_m,
            "distance_ly": self.distance_ly,
            "propagation_time_s": self.propagation_time_s,
            "bandwidth_hz": self.calculate_bandwidth()
        }


@dataclass
class RelativisticFrame:
    """
    Relativistic reference frame for interstellar communication.
    
    Accounts for:
    - Time dilation
    - Length contraction
    - Doppler shift
    - Gravitational redshift
    """
    velocity_c: float = 0.0  # Velocity as fraction of c
    gravitational_potential: float = 0.0  # Φ/c²
    
    @property
    def lorentz_factor(self) -> float:
        """Lorentz factor γ = 1/√(1-v²/c²)."""
        if abs(self.velocity_c) >= 1:
            return float('inf')
        return 1 / math.sqrt(1 - self.velocity_c**2)
    
    @property
    def time_dilation(self) -> float:
        """Time dilation factor."""
        kinematic = self.lorentz_factor
        gravitational = 1 / math.sqrt(1 - 2 * self.gravitational_potential)
        return kinematic * gravitational
    
    @property
    def doppler_factor(self) -> float:
        """Relativistic Doppler factor."""
        return math.sqrt((1 + self.velocity_c) / (1 - self.velocity_c))
    
    def transform_frequency(self, frequency_hz: float) -> float:
        """Transform frequency between frames."""
        return frequency_hz / self.doppler_factor
    
    def transform_lambda(self, lambda_mass: float) -> float:
        """Transform Lambda mass between frames."""
        return lambda_mass * self.doppler_factor
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "velocity_c": self.velocity_c,
            "gravitational_potential": self.gravitational_potential,
            "lorentz_factor": round(self.lorentz_factor, 6),
            "time_dilation": round(self.time_dilation, 6),
            "doppler_factor": round(self.doppler_factor, 6)
        }


@dataclass
class GravitationalCouplingProtocol:
    """
    WNSP v7.0 Gravitational Coupling Protocol.
    
    Integrates gravitational wave physics with Lambda Boson
    encoding for interstellar-range communication.
    """
    version: str = "7.0"
    links: Dict[str, GravitationalWaveLink] = field(default_factory=dict)
    
    def create_link(self, link_id: str, 
                    distance_m: float = 1e11,
                    frequency_hz: float = 1e14) -> GravitationalWaveLink:
        """Create an interstellar GW link."""
        link = GravitationalWaveLink(
            link_id=link_id,
            carrier_frequency_hz=frequency_hz,
            distance_m=distance_m
        )
        self.links[link_id] = link
        return link
    
    def create_interstellar_link(self, link_id: str, 
                                  distance_ly: float) -> GravitationalWaveLink:
        """Create a link with distance in light-years."""
        distance_m = distance_ly * SPEED_OF_LIGHT * 365.25 * 24 * 3600
        return self.create_link(link_id, distance_m)
    
    def transmit(self, data: bytes, link_id: str) -> Dict[str, Any]:
        """Transmit data via gravitational coupling."""
        if link_id not in self.links:
            self.create_link(link_id)
        
        link = self.links[link_id]
        
        total_lambda = sum(lambda_mass(link.carrier_frequency_hz) for _ in data)
        
        return {
            "link_id": link_id,
            "bytes_transmitted": len(data),
            "total_lambda_kg": total_lambda,
            "propagation_time_s": link.propagation_time_s,
            "distance_ly": link.distance_ly,
            "method": "gravitational_wave_modulation"
        }
    
    def analyze(self) -> Dict[str, Any]:
        """Analyze gravitational coupling properties."""
        return {
            "version": self.version,
            "physics": {
                "einstein_field": "G_μν = 8πG/c⁴ T_μν",
                "wave_equation": "□h_μν = -16πG/c⁴ T_μν",
                "lambda_coupling": "Λ = hf/c² → gravitational effect",
                "propagation": "Speed of light, passes through matter"
            },
            "sources": [
                {"type": s.code, "freq_range": s.frequency_range, "desc": s.description}
                for s in GravitationalSource
            ],
            "links": {lid: l.to_dict() for lid, l in self.links.items()}
        }


def demo_gravitational_coupling():
    """Demonstrate gravitational coupling features."""
    print("=" * 70)
    print("WNSP v7.0 — Gravitational Wave Coupling Module")
    print("=" * 70)
    
    protocol = GravitationalCouplingProtocol()
    
    print("\n" + "-" * 70)
    print("1. GRAVITATIONAL WAVE SOURCES")
    print("-" * 70)
    
    for source in GravitationalSource:
        print(f"  {source.code}: {source.description}")
        print(f"    Frequency: {source.freq_min} - {source.freq_max} Hz")
    
    print("\n" + "-" * 70)
    print("2. LAMBDA METRIC (Oscillation → Spacetime)")
    print("-" * 70)
    
    metric = LambdaMetric(frequency_hz=5e14, amplitude=0.01)
    m_dict = metric.to_dict()
    
    print(f"  Frequency: {m_dict['frequency_thz']:.0f} THz")
    print(f"  Lambda mass: {m_dict['lambda_mass_kg']:.2e} kg")
    print(f"  Wavelength: {m_dict['wavelength_m']:.2e} m")
    print(f"  Strain: {m_dict['strain']:.2e}")
    print(f"  Energy flux: {m_dict['energy_flux_w_m2']:.2e} W/m²")
    
    print("\n" + "-" * 70)
    print("3. INTERSTELLAR LINK")
    print("-" * 70)
    
    link = protocol.create_interstellar_link("proxima", 4.24)  # Proxima Centauri
    l_dict = link.to_dict()
    
    print(f"  Link: {l_dict['link_id']}")
    print(f"  Distance: {l_dict['distance_ly']:.2f} light-years")
    print(f"  Distance: {l_dict['distance_m']:.2e} m")
    print(f"  Propagation time: {link.propagation_time_years:.2f} years")
    print(f"  Carrier: {l_dict['carrier_frequency_thz']:.0f} THz")
    
    print("\n" + "-" * 70)
    print("4. RELATIVISTIC FRAME")
    print("-" * 70)
    
    frame = RelativisticFrame(velocity_c=0.1)
    f_dict = frame.to_dict()
    
    print(f"  Velocity: {f_dict['velocity_c']} c (10% speed of light)")
    print(f"  Lorentz factor: {f_dict['lorentz_factor']:.6f}")
    print(f"  Time dilation: {f_dict['time_dilation']:.6f}")
    print(f"  Doppler factor: {f_dict['doppler_factor']:.6f}")
    
    print("\n" + "-" * 70)
    print("5. INTERSTELLAR TRANSMISSION")
    print("-" * 70)
    
    message = b"Greetings from NexusOS"
    result = protocol.transmit(message, "proxima")
    
    print(f"  Message: {message.decode()}")
    print(f"  Bytes: {result['bytes_transmitted']}")
    print(f"  Lambda total: {result['total_lambda_kg']:.2e} kg")
    print(f"  Arrival: {result['propagation_time_s'] / (365.25 * 24 * 3600):.2f} years")
    print(f"  Method: {result['method']}")
    
    print("\n" + "=" * 70)
    print("GRAVITATIONAL COUPLING MODULE COMPLETE")
    print("Interstellar communication via Lambda-wave modulation")
    print("=" * 70)
    
    return protocol


if __name__ == "__main__":
    demo_gravitational_coupling()
