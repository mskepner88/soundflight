import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { StudioSession, sanitizeVisualsPatch } from '../server/session.mjs';
import { executeDawTool, DAW_TOOLS } from '../server/mcp.mjs';

describe('3D Visualizer User Options (Zoom, Speed, Colors, Shapes, Layers)', () => {
  it('sanitizes and clamps visual option values safely', () => {
    const clean = sanitizeVisualsPatch({
      cameraZoom: 9.9,
      tunnelSpeed: -2.0,
      coreGlow: 5.0,
      palette: 'sunset_vapor',
      ringShape: 'hexagon',
      noteShape: 'octahedron',
      coreShape: 'torus_knot',
      wireframe: true,
      colorCycle: true,
      customPrimaryColor: '#ff00aa',
      customSecondaryColor: 'not-a-hex',
      showSlabs: false,
      showWaveform: false,
      showStarfield: true,
    });

    assert.equal(clean.cameraZoom, 2.5);
    assert.equal(clean.tunnelSpeed, 0);
    assert.equal(clean.coreGlow, 1.5);
    assert.equal(clean.palette, 'sunset_vapor');
    assert.equal(clean.ringShape, 'hexagon');
    assert.equal(clean.noteShape, 'octahedron');
    assert.equal(clean.coreShape, 'torus_knot');
    assert.equal(clean.wireframe, true);
    assert.equal(clean.colorCycle, true);
    assert.equal(clean.customPrimaryColor, '#ff00aa');
    assert.equal(clean.customSecondaryColor, undefined, 'Invalid hex color must be rejected');
    assert.equal(clean.showSlabs, false);
    assert.equal(clean.showWaveform, false);
    assert.equal(clean.showStarfield, true);

    // Reject unknown palette / shape values
    const bad = sanitizeVisualsPatch({
      palette: 'invalid_palette',
      ringShape: 'banana',
      noteShape: 'invalid',
      coreShape: 'invalid',
    });
    assert.deepEqual(bad, {});
  });

  it('updates visual options via session_control MCP tool, persists in .helium.json, and supports Undo/Redo', () => {
    const session = new StudioSession();
    assert.equal(session.state.visuals.cameraZoom, 1.0);
    assert.equal(session.state.visuals.ringShape, 'torus');
    assert.equal(session.state.visuals.noteShape, 'box');
    assert.equal(session.state.visuals.coreShape, 'sphere');

    const res = executeDawTool(session, 'session_control', {
      visuals: {
        cameraZoom: 2.1,
        tunnelSpeed: 2.4,
        palette: 'arctic_ice',
        ringShape: 'triangle',
        noteShape: 'sphere',
        coreShape: 'icosahedron',
        wireframe: true,
        colorCycle: true,
        customPrimaryColor: '#00ffd5',
        customSecondaryColor: '#ff44cc',
        showGoldDiscs: true,
        showSlabs: false,
      },
    });
    assert.equal(res.ok, true);
    assert.equal(session.state.visuals.cameraZoom, 2.1);
    assert.equal(session.state.visuals.tunnelSpeed, 2.4);
    assert.equal(session.state.visuals.palette, 'arctic_ice');
    assert.equal(session.state.visuals.ringShape, 'triangle');
    assert.equal(session.state.visuals.noteShape, 'sphere');
    assert.equal(session.state.visuals.coreShape, 'icosahedron');
    assert.equal(session.state.visuals.wireframe, true);
    assert.equal(session.state.visuals.colorCycle, true);
    assert.equal(session.state.visuals.customPrimaryColor, '#00ffd5');
    assert.equal(session.state.visuals.showSlabs, false);

    // Round-trip through portable .helium.json project export/import
    const exported = session.exportProjectJson();
    const restored = new StudioSession();
    assert.equal(restored.importProjectJson(exported).ok, true);
    assert.equal(restored.state.visuals.cameraZoom, 2.1);
    assert.equal(restored.state.visuals.ringShape, 'triangle');
    assert.equal(restored.state.visuals.coreShape, 'icosahedron');
    assert.equal(restored.state.visuals.wireframe, true);

    // Undo reverts visual customization cleanly
    session.undo();
    assert.equal(session.state.visuals.cameraZoom, 1.0);
    assert.equal(session.state.visuals.ringShape, 'torus');
    assert.equal(session.state.visuals.wireframe, false);
  });

  it('exposes zoom, speed, palettes, shapes, wireframe, and colorCycle in MCP session_control schema', () => {
    const tool = DAW_TOOLS.find((t) => t.name === 'session_control');
    assert.ok(tool);
    const visProps = tool.inputSchema.properties.visuals.properties;
    for (const key of [
      'cameraZoom',
      'tunnelSpeed',
      'palette',
      'ringShape',
      'noteShape',
      'coreShape',
      'wireframe',
      'colorCycle',
      'customPrimaryColor',
      'customSecondaryColor',
      'showSlabs',
      'showWaveform',
      'showStarfield',
    ]) {
      assert.ok(visProps[key], `Missing visuals.${key} in session_control MCP schema`);
    }
    assert.equal(visProps.palette.enum.length, 8);
  });
});
