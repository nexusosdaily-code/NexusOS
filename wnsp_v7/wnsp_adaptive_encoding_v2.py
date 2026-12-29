"""
WNSP v5.0 — Adaptive Encoding V2 Module
========================================

Dynamic optimization engine with goal-based encoding and content analysis.

Optimization Goals:
- THROUGHPUT: Maximize data rate
- LATENCY: Minimize delay
- ENERGY: Minimize power consumption
- RELIABILITY: Maximize redundancy
- COST: Minimize NXT (token cost)
- BALANCED: Default balanced mode

Content Analysis:
- Entropy measurement
- Pattern detection
- Scientific symbol recognition
- Content type classification

Author: NexusOS / Founder Te Rata Pou
License: GPL v3.0
"""

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Any, Optional, Callable
from enum import Enum

PLANCK_CONSTANT = 6.62607015e-34  # J·s


class OptimizationGoal(Enum):
    """
    Optimization goals for adaptive encoding.
    
    Each goal prioritizes different aspects of data transmission.
    """
    THROUGHPUT = ("throughput", "Maximize data rate", 1.0, 0.5, 0.8)
    LATENCY = ("latency", "Minimize delay", 0.7, 1.0, 0.6)
    ENERGY = ("energy", "Minimize power", 0.5, 0.6, 0.4)
    RELIABILITY = ("reliability", "Maximize redundancy", 0.6, 0.4, 1.0)
    COST = ("cost", "Minimize NXT", 0.4, 0.7, 0.5)
    BALANCED = ("balanced", "Balanced optimization", 0.7, 0.7, 0.7)
    
    def __init__(self, code: str, description: str, 
                 capacity_weight: float, speed_weight: float, redundancy_weight: float):
        self.code = code
        self._description = description
        self.capacity_weight = capacity_weight
        self.speed_weight = speed_weight
        self.redundancy_weight = redundancy_weight
    
    @property
    def description(self) -> str:
        return self._description
    
    @property
    def weights(self) -> Dict[str, float]:
        """Get all weights as dictionary."""
        return {
            "capacity": self.capacity_weight,
            "speed": self.speed_weight,
            "redundancy": self.redundancy_weight
        }


class ContentType(Enum):
    """
    Content type classification for encoding optimization.
    """
    TEXT = ("text", "Plain text content", 0.8, ["utf-8", "ascii"])
    BINARY = ("binary", "Binary data", 0.6, ["raw", "hex"])
    BLOCKCHAIN = ("blockchain", "Blockchain transactions", 0.9, ["tx", "block"])
    SCIENTIFIC = ("scientific", "Scientific data with symbols", 0.95, ["formula", "data"])
    COMPRESSED = ("compressed", "Pre-compressed data", 0.5, ["gzip", "lz4"])
    UNKNOWN = ("unknown", "Unknown content type", 0.7, ["auto"])
    
    def __init__(self, code: str, description: str, 
                 encoding_efficiency: float, formats: List[str]):
        self.code = code
        self._description = description
        self.encoding_efficiency = encoding_efficiency
        self.supported_formats = formats
    
    @property
    def description(self) -> str:
        return self._description


@dataclass
class ContentAnalysis:
    """
    Results of content analysis.
    """
    content_type: ContentType
    entropy: float  # 0.0-1.0 (0=highly ordered, 1=random)
    pattern_score: float  # 0.0-1.0 (0=no patterns, 1=highly patterned)
    scientific_symbols: int  # Count of detected scientific symbols
    estimated_compressibility: float  # 0.0-1.0 (0=incompressible, 1=highly compressible)
    size_bytes: int
    
    @property
    def is_compressible(self) -> bool:
        """Check if content is worth compressing."""
        return self.estimated_compressibility > 0.3
    
    @property
    def is_scientific(self) -> bool:
        """Check if content contains scientific notation."""
        return self.scientific_symbols > 0
    
    @property
    def recommended_encoding(self) -> str:
        """Get recommended encoding based on analysis."""
        if self.is_scientific:
            return "wavelang"
        elif self.entropy < 0.3:
            return "pattern_optimized"
        elif self.is_compressible:
            return "compressed"
        else:
            return "standard"
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "content_type": self.content_type.code,
            "entropy": round(self.entropy, 3),
            "pattern_score": round(self.pattern_score, 3),
            "scientific_symbols": self.scientific_symbols,
            "compressibility": round(self.estimated_compressibility, 3),
            "size_bytes": self.size_bytes,
            "recommended_encoding": self.recommended_encoding
        }


@dataclass
class EncodingStrategy:
    """
    Complete encoding strategy based on analysis and goal.
    """
    goal: OptimizationGoal
    analysis: ContentAnalysis
    channels_to_use: int
    bits_per_channel: int
    redundancy_factor: float
    estimated_throughput_bps: float
    estimated_latency_ms: float
    estimated_cost_nxt: float
    
    @property
    def total_capacity_bits(self) -> int:
        """Total capacity in bits."""
        return self.channels_to_use * self.bits_per_channel
    
    @property
    def effective_capacity_bits(self) -> int:
        """Effective capacity after redundancy."""
        return int(self.total_capacity_bits / self.redundancy_factor)
    
    @property
    def efficiency(self) -> float:
        """Encoding efficiency (0.0-1.0)."""
        return self.effective_capacity_bits / self.total_capacity_bits if self.total_capacity_bits > 0 else 0
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "goal": self.goal.code,
            "content_type": self.analysis.content_type.code,
            "channels": self.channels_to_use,
            "bits_per_channel": self.bits_per_channel,
            "total_capacity_bits": self.total_capacity_bits,
            "effective_capacity_bits": self.effective_capacity_bits,
            "redundancy_factor": self.redundancy_factor,
            "efficiency": round(self.efficiency, 3),
            "throughput_bps": self.estimated_throughput_bps,
            "latency_ms": self.estimated_latency_ms,
            "cost_nxt": self.estimated_cost_nxt
        }


class ContentAnalyzer:
    """
    Analyzer for content classification and optimization.
    """
    
    # Scientific symbols and patterns
    SCIENTIFIC_PATTERNS = [
        "Λ", "λ", "ℏ", "π", "∞", "∑", "∫", "∂", "∇", "×",  # Math/physics
        "E=", "hf", "mc²", "c²", "f=",  # Equations
        "Hz", "THz", "GHz", "MHz", "nm", "kg", "eV", "J"  # Units
    ]
    
    def analyze(self, data: bytes) -> ContentAnalysis:
        """
        Analyze content for optimal encoding.
        
        Args:
            data: Raw bytes to analyze
        
        Returns:
            ContentAnalysis with results
        """
        # Decode for text analysis
        try:
            text = data.decode('utf-8')
            is_text = True
        except UnicodeDecodeError:
            text = ""
            is_text = False
        
        # Calculate entropy
        entropy = self._calculate_entropy(data)
        
        # Detect patterns
        pattern_score = self._detect_patterns(data)
        
        # Count scientific symbols
        scientific_symbols = self._count_scientific(text) if is_text else 0
        
        # Estimate compressibility
        compressibility = self._estimate_compressibility(data, entropy, pattern_score)
        
        # Classify content type
        content_type = self._classify_content(data, is_text, scientific_symbols)
        
        return ContentAnalysis(
            content_type=content_type,
            entropy=entropy,
            pattern_score=pattern_score,
            scientific_symbols=scientific_symbols,
            estimated_compressibility=compressibility,
            size_bytes=len(data)
        )
    
    def _calculate_entropy(self, data: bytes) -> float:
        """Calculate Shannon entropy (0.0-1.0 normalized)."""
        if not data:
            return 0.0
        
        # Count byte frequencies
        freq = [0] * 256
        for byte in data:
            freq[byte] += 1
        
        # Calculate entropy
        entropy = 0.0
        n = len(data)
        for count in freq:
            if count > 0:
                p = count / n
                entropy -= p * math.log2(p)
        
        # Normalize to 0-1 (max entropy is 8 bits)
        return entropy / 8.0
    
    def _detect_patterns(self, data: bytes) -> float:
        """Detect repeating patterns (0.0-1.0)."""
        if len(data) < 4:
            return 0.0
        
        # Check for repeated sequences
        pattern_matches = 0
        total_checks = 0
        
        for window_size in [2, 4, 8, 16]:
            if len(data) < window_size * 2:
                continue
            
            for i in range(len(data) - window_size * 2):
                pattern = data[i:i+window_size]
                if pattern == data[i+window_size:i+window_size*2]:
                    pattern_matches += 1
                total_checks += 1
        
        return pattern_matches / total_checks if total_checks > 0 else 0.0
    
    def _count_scientific(self, text: str) -> int:
        """Count scientific symbols and patterns."""
        count = 0
        for pattern in self.SCIENTIFIC_PATTERNS:
            count += text.count(pattern)
        return count
    
    def _estimate_compressibility(self, data: bytes, entropy: float, pattern_score: float) -> float:
        """Estimate how compressible the data is."""
        # Low entropy + high patterns = highly compressible
        return max(0, min(1, (1 - entropy) * 0.6 + pattern_score * 0.4))
    
    def _classify_content(self, data: bytes, is_text: bool, scientific_count: int) -> ContentType:
        """Classify content type."""
        # Check for compression headers
        if len(data) >= 2:
            if data[:2] == b'\x1f\x8b':  # gzip
                return ContentType.COMPRESSED
            if data[:4] == b'\x04\x22\x4d\x18':  # lz4
                return ContentType.COMPRESSED
        
        # Check for blockchain patterns
        if len(data) >= 4:
            if data[:4] in [b'NX5:', b'TX::', b'BLK:']:
                return ContentType.BLOCKCHAIN
        
        if is_text:
            if scientific_count > 5:
                return ContentType.SCIENTIFIC
            return ContentType.TEXT
        
        return ContentType.BINARY


@dataclass
class AdaptiveEncoderV2:
    """
    Adaptive Encoding V2 with goal-based optimization.
    
    Features:
    - Content analysis (entropy, patterns, type)
    - Goal-based optimization (throughput, latency, etc.)
    - Dynamic channel allocation
    - Scientific content recognition
    
    Usage:
        encoder = AdaptiveEncoderV2()
        strategy = encoder.optimize(data, goal=OptimizationGoal.THROUGHPUT)
    """
    
    max_channels: int = 25600  # Full v5.0 capacity
    base_throughput_bps: float = 1e9  # 1 Gbps base
    base_latency_ms: float = 1.0
    base_cost_nxt: float = 0.001
    
    def __post_init__(self):
        self.analyzer = ContentAnalyzer()
    
    def analyze_content(self, data: bytes) -> ContentAnalysis:
        """Analyze content for optimization."""
        return self.analyzer.analyze(data)
    
    def optimize(self, data: bytes, goal: OptimizationGoal = OptimizationGoal.BALANCED) -> EncodingStrategy:
        """
        Optimize encoding for given data and goal.
        
        Args:
            data: Data to encode
            goal: Optimization goal
        
        Returns:
            EncodingStrategy with optimal parameters
        """
        analysis = self.analyze_content(data)
        
        # Calculate optimal channels based on data size
        size_bytes = len(data)
        min_channels = max(1, size_bytes // 100)  # At least 1 byte per 100 channels
        
        # Adjust based on goal weights
        if goal == OptimizationGoal.THROUGHPUT:
            channels = min(self.max_channels, min_channels * 4)
            bits_per_channel = 12
            redundancy = 1.2
        elif goal == OptimizationGoal.LATENCY:
            channels = min(self.max_channels, min_channels * 2)
            bits_per_channel = 8
            redundancy = 1.1
        elif goal == OptimizationGoal.ENERGY:
            channels = min(self.max_channels // 4, min_channels)
            bits_per_channel = 4
            redundancy = 1.0
        elif goal == OptimizationGoal.RELIABILITY:
            channels = min(self.max_channels, min_channels * 3)
            bits_per_channel = 8
            redundancy = 2.0
        elif goal == OptimizationGoal.COST:
            channels = min(self.max_channels // 8, min_channels)
            bits_per_channel = 4
            redundancy = 1.0
        else:  # BALANCED
            channels = min(self.max_channels // 2, min_channels * 2)
            bits_per_channel = 8
            redundancy = 1.5
        
        # Ensure minimum viable channels
        channels = max(1, channels)
        
        # Calculate estimates
        throughput = self.base_throughput_bps * goal.capacity_weight * channels / 100
        latency = self.base_latency_ms / goal.speed_weight
        cost = self.base_cost_nxt * channels / 100
        
        return EncodingStrategy(
            goal=goal,
            analysis=analysis,
            channels_to_use=channels,
            bits_per_channel=bits_per_channel,
            redundancy_factor=redundancy,
            estimated_throughput_bps=throughput,
            estimated_latency_ms=latency,
            estimated_cost_nxt=cost
        )
    
    def auto_optimize(self, data: bytes) -> EncodingStrategy:
        """
        Automatically select best goal and optimize.
        
        Selects goal based on content analysis.
        """
        analysis = self.analyze_content(data)
        
        # Select goal based on content
        if analysis.content_type == ContentType.BLOCKCHAIN:
            goal = OptimizationGoal.RELIABILITY
        elif analysis.content_type == ContentType.SCIENTIFIC:
            goal = OptimizationGoal.THROUGHPUT
        elif analysis.is_compressible:
            goal = OptimizationGoal.ENERGY
        elif analysis.size_bytes > 100000:  # Large data
            goal = OptimizationGoal.THROUGHPUT
        elif analysis.size_bytes < 1000:  # Small data
            goal = OptimizationGoal.LATENCY
        else:
            goal = OptimizationGoal.BALANCED
        
        return self.optimize(data, goal)
    
    def goal_comparison(self, data: bytes) -> Dict[str, EncodingStrategy]:
        """Compare all goals for given data."""
        return {
            goal.code: self.optimize(data, goal)
            for goal in OptimizationGoal
        }
    
    def analyze(self) -> Dict[str, Any]:
        """Get encoder analysis."""
        return {
            "module": "WNSP v5.0 Adaptive Encoding V2",
            "description": "Goal-based optimization with content analysis",
            "max_channels": self.max_channels,
            "optimization_goals": [
                {"goal": g.code, "description": g.description, "weights": g.weights}
                for g in OptimizationGoal
            ],
            "content_types": [
                {"type": t.code, "description": t.description, "efficiency": t.encoding_efficiency}
                for t in ContentType
            ],
            "scientific_patterns": ContentAnalyzer.SCIENTIFIC_PATTERNS[:10],
            "features": [
                "Entropy-based encoding selection",
                "Pattern detection for compression",
                "Scientific symbol recognition",
                "Content type classification",
                "Goal-weighted channel allocation"
            ]
        }


def demo_adaptive_encoding():
    """Demonstrate adaptive encoding V2."""
    print("=" * 60)
    print("WNSP v5.0 Adaptive Encoding V2 Demo")
    print("=" * 60)
    
    encoder = AdaptiveEncoderV2()
    analysis = encoder.analyze()
    
    print(f"\nModule: {analysis['module']}")
    print(f"Description: {analysis['description']}")
    print(f"Max channels: {analysis['max_channels']:,}")
    
    print("\n" + "-" * 60)
    print("Optimization Goals:")
    print("-" * 60)
    for goal in analysis['optimization_goals']:
        print(f"  {goal['goal']:12} | {goal['description']}")
    
    print("\n" + "-" * 60)
    print("Content Types:")
    print("-" * 60)
    for ctype in analysis['content_types']:
        print(f"  {ctype['type']:12} | {ctype['description']}")
    
    # Test with sample data
    print("\n" + "-" * 60)
    print("Sample Encodings:")
    print("-" * 60)
    
    test_cases = [
        (b"Hello, NexusOS!", "Small text"),
        ("Lambda = hf/c^2 where h = 6.626e-34 J*s".encode('utf-8'), "Scientific"),
        (b"NX5:TX:abc123..." + b"0" * 1000, "Blockchain"),
        (bytes(range(256)) * 10, "Binary data"),
    ]
    
    for data, label in test_cases:
        strategy = encoder.auto_optimize(data)
        print(f"\n  {label}:")
        print(f"    Content type: {strategy.analysis.content_type.code}")
        print(f"    Goal selected: {strategy.goal.code}")
        print(f"    Channels: {strategy.channels_to_use}")
        print(f"    Capacity: {strategy.total_capacity_bits} bits")
    
    print("\n" + "-" * 60)
    print("Goal Comparison (1KB text):")
    print("-" * 60)
    
    test_data = b"NexusOS " * 128  # 1KB
    comparison = encoder.goal_comparison(test_data)
    
    print(f"  {'Goal':12} | {'Channels':>8} | {'Throughput':>12} | {'Latency':>10}")
    print(f"  {'-'*12}-+-{'-'*8}-+-{'-'*12}-+-{'-'*10}")
    for goal_code, strat in comparison.items():
        print(f"  {goal_code:12} | {strat.channels_to_use:>8} | "
              f"{strat.estimated_throughput_bps/1e6:>9.1f} Mbps | "
              f"{strat.estimated_latency_ms:>7.2f} ms")
    
    print("\n" + "=" * 60)
    print("Adaptive Encoding V2 Demo Complete")
    print("=" * 60)
    
    return analysis


if __name__ == "__main__":
    demo_adaptive_encoding()
