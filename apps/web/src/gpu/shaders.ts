/**
 * WGSL shader for compositing textured quads with 2D transform, crop, and opacity.
 * Uniform layout (16 floats = 64 bytes, 16-byte aligned):
 *   [0..1]:   scale (vec2<f32>) - NDC half-size scaling
 *   [2..3]:   offset (vec2<f32>) - NDC translation
 *   [4..7]:   crop (vec4<f32>) - left, top, right, bottom in [0, 1]
 *   [8]:      rotationRad (f32)
 *   [9]:      opacity (f32)
 *   [10]:     canvasAspect (f32) - width / height
 *   [11]:     _pad (f32)
 */
export const COMPOSITOR_WGSL = /* wgsl */ `
struct LayerUniforms {
  scale: vec2<f32>,
  offset: vec2<f32>,
  crop: vec4<f32>,
  rotationRad: f32,
  opacity: f32,
  canvasAspect: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> u: LayerUniforms;
@group(0) @binding(1) var layerSampler: sampler;
@group(0) @binding(2) var layerTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VertexOut {
  // Two triangles covering [-1, 1] quad
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
  );
  var uvs = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0),
    vec2<f32>(0.0, 1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(1.0, 0.0),
  );

  let p = positions[vid];
  // Scale in pixel-aspect space, rotate in isotropic space, then map back to NDC
  let scaled = p * u.scale;
  let iso = vec2<f32>(scaled.x * u.canvasAspect, scaled.y);
  let c = cos(u.rotationRad);
  let s = sin(u.rotationRad);
  let rotatedIso = vec2<f32>(
    iso.x * c - iso.y * s,
    iso.x * s + iso.y * c,
  );
  let finalPos = vec2<f32>(rotatedIso.x / u.canvasAspect, rotatedIso.y) + u.offset;

  var out: VertexOut;
  out.pos = vec4<f32>(finalPos, 0.0, 1.0);
  out.uv = uvs[vid];
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  // Sample in uniform control flow before applying crop mask
  let tex = textureSample(layerTexture, layerSampler, in.uv);
  // u.crop = (left, top, right, bottom)
  if (
    in.uv.x < u.crop.x ||
    in.uv.x > (1.0 - u.crop.z) ||
    in.uv.y < u.crop.y ||
    in.uv.y > (1.0 - u.crop.w)
  ) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  return vec4<f32>(tex.rgb, tex.a * u.opacity);
}
`;
