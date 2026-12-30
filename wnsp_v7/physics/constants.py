"""
NexusOS Physics Constants
=========================

Fundamental physical constants used across all WNSP protocol versions.
Based on CODATA 2018 recommended values (exact where defined).

Physics Foundation:
- E = hf (Planck 1900): Energy from frequency
- E = mc² (Einstein 1905): Mass-energy equivalence  
- Λ = hf/c² (Lambda Boson 2025): Oscillation IS mass

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from typing import Dict, Any

# =============================================================================
# FUNDAMENTAL CONSTANTS (CODATA 2018 - Exact values where defined)
# =============================================================================

# Planck constant (exact since 2019 SI redefinition)
PLANCK_CONSTANT = 6.62607015e-34  # J·s
PLANCK_CONSTANT_EV = 4.135667696e-15  # eV·s
HBAR = PLANCK_CONSTANT / (2 * math.pi)  # Reduced Planck constant ℏ

# Speed of light in vacuum (exact, defines the meter)
SPEED_OF_LIGHT = 299792458  # m/s
C = SPEED_OF_LIGHT  # Alias

# Gravitational constant
GRAVITATIONAL_CONSTANT = 6.67430e-11  # m³/(kg·s²)
G = GRAVITATIONAL_CONSTANT  # Alias

# Boltzmann constant (exact since 2019 SI redefinition)
BOLTZMANN_CONSTANT = 1.380649e-23  # J/K
K_B = BOLTZMANN_CONSTANT  # Alias

# Elementary charge (exact since 2019 SI redefinition)
ELEMENTARY_CHARGE = 1.602176634e-19  # C
E_CHARGE = ELEMENTARY_CHARGE  # Alias

# Electron mass
ELECTRON_MASS = 9.1093837015e-31  # kg
M_E = ELECTRON_MASS  # Alias

# Proton mass
PROTON_MASS = 1.67262192369e-27  # kg
M_P = PROTON_MASS  # Alias

# Avogadro constant (exact since 2019 SI redefinition)
AVOGADRO_CONSTANT = 6.02214076e23  # 1/mol
N_A = AVOGADRO_CONSTANT  # Alias

# Vacuum permittivity
VACUUM_PERMITTIVITY = 8.8541878128e-12  # F/m
EPSILON_0 = VACUUM_PERMITTIVITY  # Alias

# Vacuum permeability
VACUUM_PERMEABILITY = 1.25663706212e-6  # H/m
MU_0 = VACUUM_PERMEABILITY  # Alias

# Fine-structure constant
FINE_STRUCTURE_CONSTANT = 7.2973525693e-3  # dimensionless
ALPHA = FINE_STRUCTURE_CONSTANT  # Alias

# =============================================================================
# DERIVED CONSTANTS
# =============================================================================

# Planck units (natural units where ℏ = c = G = 1)
PLANCK_LENGTH = math.sqrt(HBAR * G / C**3)  # ~1.616e-35 m
PLANCK_TIME = PLANCK_LENGTH / C  # ~5.391e-44 s
PLANCK_MASS = math.sqrt(HBAR * C / G)  # ~2.176e-8 kg
PLANCK_ENERGY = PLANCK_MASS * C**2  # ~1.956e9 J
PLANCK_TEMPERATURE = PLANCK_ENERGY / K_B  # ~1.417e32 K

# Compton wavelength of electron
COMPTON_WAVELENGTH = PLANCK_CONSTANT / (M_E * C)  # ~2.426e-12 m

# Bohr radius
BOHR_RADIUS = HBAR / (M_E * C * ALPHA)  # ~5.292e-11 m

# Rydberg constant
RYDBERG_CONSTANT = M_E * E_CHARGE**4 / (8 * EPSILON_0**2 * PLANCK_CONSTANT**3 * C)

# Stefan-Boltzmann constant
STEFAN_BOLTZMANN = (math.pi**2 * K_B**4) / (60 * HBAR**3 * C**2)

# =============================================================================
# LAMBDA BOSON CONSTANTS (NexusOS 2025)
# =============================================================================

def lambda_mass(frequency: float) -> float:
    """
    Calculate Lambda Boson mass from frequency.
    
    Λ = hf/c² (Oscillation IS mass)
    
    Args:
        frequency: Oscillation frequency in Hz
    
    Returns:
        Lambda mass in kg
    """
    return (PLANCK_CONSTANT * frequency) / (C**2)


def frequency_from_lambda(lambda_mass_kg: float) -> float:
    """
    Calculate frequency from Lambda Boson mass.
    
    f = Λc²/h
    
    Args:
        lambda_mass_kg: Lambda mass in kg
    
    Returns:
        Frequency in Hz
    """
    return (lambda_mass_kg * C**2) / PLANCK_CONSTANT


def energy_from_frequency(frequency: float) -> float:
    """
    Calculate photon energy from frequency.
    
    E = hf (Planck relation)
    
    Args:
        frequency: Frequency in Hz
    
    Returns:
        Energy in Joules
    """
    return PLANCK_CONSTANT * frequency


def frequency_from_wavelength(wavelength_m: float) -> float:
    """
    Calculate frequency from wavelength.
    
    f = c/λ
    
    Args:
        wavelength_m: Wavelength in meters
    
    Returns:
        Frequency in Hz
    """
    return C / wavelength_m


def wavelength_from_frequency(frequency: float) -> float:
    """
    Calculate wavelength from frequency.
    
    λ = c/f
    
    Args:
        frequency: Frequency in Hz
    
    Returns:
        Wavelength in meters
    """
    return C / frequency


# =============================================================================
# QUANTUM MECHANICS CONSTANTS
# =============================================================================

# Quantum entanglement Bell states
BELL_PHI_PLUS = "|Φ+⟩ = (|00⟩ + |11⟩)/√2"
BELL_PHI_MINUS = "|Φ-⟩ = (|00⟩ - |11⟩)/√2"
BELL_PSI_PLUS = "|Ψ+⟩ = (|01⟩ + |10⟩)/√2"
BELL_PSI_MINUS = "|Ψ-⟩ = (|01⟩ - |10⟩)/√2"

# Heisenberg uncertainty limit
HEISENBERG_LIMIT = HBAR / 2  # ΔX·ΔP ≥ ℏ/2

# =============================================================================
# ELECTROMAGNETIC SPECTRUM BANDS (for WNSP)
# =============================================================================

# Visible light range (nm)
VISIBLE_MIN_NM = 380.0  # Violet
VISIBLE_MAX_NM = 780.0  # Red

# UV bands (nm)
UV_A_MIN = 315.0
UV_A_MAX = 400.0
UV_B_MIN = 280.0
UV_B_MAX = 315.0
UV_C_MIN = 100.0
UV_C_MAX = 280.0

# Infrared bands (nm)
IR_NEAR_MIN = 780.0
IR_NEAR_MAX = 2500.0

# =============================================================================
# VACUUM ENERGY CONSTANTS
# =============================================================================

def zero_point_energy(frequency: float) -> float:
    """
    Calculate zero-point energy for a quantum harmonic oscillator.
    
    E_0 = ½ℏω = ½hf
    
    Args:
        frequency: Oscillation frequency in Hz
    
    Returns:
        Zero-point energy in Joules
    """
    return 0.5 * PLANCK_CONSTANT * frequency


def casimir_pressure(separation_m: float) -> float:
    """
    Calculate Casimir pressure between parallel plates.
    
    P = -π²ℏc / (240 d⁴)
    
    Args:
        separation_m: Plate separation in meters
    
    Returns:
        Pressure in Pascals (negative = attractive)
    """
    return -(math.pi**2 * HBAR * C) / (240 * separation_m**4)


# =============================================================================
# GRAVITATIONAL WAVE CONSTANTS
# =============================================================================

# Characteristic strain sensitivity (LIGO-class)
GW_STRAIN_SENSITIVITY = 1e-23  # dimensionless strain h

def gravitational_wave_frequency(mass_kg: float, radius_m: float) -> float:
    """
    Estimate gravitational wave frequency from orbital parameters.
    
    f_GW ≈ (1/π) √(GM/r³)
    
    Args:
        mass_kg: Total mass in kg
        radius_m: Orbital radius in meters
    
    Returns:
        GW frequency in Hz
    """
    return (1/math.pi) * math.sqrt(G * mass_kg / radius_m**3)


# =============================================================================
# TOPOLOGICAL CONSTANTS
# =============================================================================

# Berry phase quantum (2π)
BERRY_PHASE_QUANTUM = 2 * math.pi

# Chern number for topologically protected states
CHERN_NUMBER_TRIVIAL = 0
CHERN_NUMBER_NONTRIVIAL = 1

# =============================================================================
# METAMATERIAL CONSTANTS
# =============================================================================

def refractive_index(epsilon_r: float, mu_r: float) -> float:
    """
    Calculate refractive index from permittivity and permeability.
    
    n = √(εμ) (can be negative for metamaterials)
    
    Args:
        epsilon_r: Relative permittivity
        mu_r: Relative permeability
    
    Returns:
        Refractive index (negative for double-negative materials)
    """
    product = epsilon_r * mu_r
    if product < 0:
        return -math.sqrt(abs(product))
    return math.sqrt(product)


# =============================================================================
# UTILITY FUNCTIONS
# =============================================================================

def all_constants() -> Dict[str, Any]:
    """Get dictionary of all fundamental constants."""
    return {
        "planck_constant": PLANCK_CONSTANT,
        "planck_constant_ev": PLANCK_CONSTANT_EV,
        "hbar": HBAR,
        "speed_of_light": SPEED_OF_LIGHT,
        "gravitational_constant": GRAVITATIONAL_CONSTANT,
        "boltzmann_constant": BOLTZMANN_CONSTANT,
        "elementary_charge": ELEMENTARY_CHARGE,
        "electron_mass": ELECTRON_MASS,
        "proton_mass": PROTON_MASS,
        "avogadro_constant": AVOGADRO_CONSTANT,
        "vacuum_permittivity": VACUUM_PERMITTIVITY,
        "vacuum_permeability": VACUUM_PERMEABILITY,
        "fine_structure_constant": FINE_STRUCTURE_CONSTANT,
        "planck_length": PLANCK_LENGTH,
        "planck_time": PLANCK_TIME,
        "planck_mass": PLANCK_MASS,
        "planck_energy": PLANCK_ENERGY,
        "planck_temperature": PLANCK_TEMPERATURE,
        "heisenberg_limit": HEISENBERG_LIMIT
    }


def lambda_boson_summary(frequency: float) -> Dict[str, float]:
    """
    Get complete Lambda Boson properties for a frequency.
    
    Args:
        frequency: Frequency in Hz
    
    Returns:
        Dictionary with energy, lambda mass, wavelength
    """
    return {
        "frequency_hz": frequency,
        "frequency_thz": frequency / 1e12,
        "wavelength_m": wavelength_from_frequency(frequency),
        "wavelength_nm": wavelength_from_frequency(frequency) * 1e9,
        "energy_j": energy_from_frequency(frequency),
        "energy_ev": energy_from_frequency(frequency) / ELEMENTARY_CHARGE,
        "lambda_mass_kg": lambda_mass(frequency),
        "zero_point_energy_j": zero_point_energy(frequency)
    }


if __name__ == "__main__":
    print("NexusOS Physics Constants")
    print("=" * 50)
    
    for name, value in all_constants().items():
        print(f"  {name}: {value:.6e}")
    
    print("\nLambda Boson Example (580 nm yellow light):")
    freq = frequency_from_wavelength(580e-9)
    summary = lambda_boson_summary(freq)
    for key, val in summary.items():
        print(f"  {key}: {val:.6e}")
