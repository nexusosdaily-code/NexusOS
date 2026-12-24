Pod::Spec.new do |s|
  s.name = 'NexusOffline'
  s.version = '1.0.0'
  s.summary = 'NexusOS BLE pilot and device signing'
  s.description = 'Foreground CoreBluetooth peripheral and protected device signing for the NexusOS WLS pilot.'
  s.license = { :type => 'MIT' }
  s.author = 'NexusOS'
  s.homepage = 'https://wnsp.io'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
  s.frameworks = 'CoreBluetooth', 'CryptoKit', 'Security'
end
