// Gekuerzte ffprobe-Ausgaben, wie sie echte Dateien liefern (nur die genutzten Felder).

/** Handyclip: hochkant gefilmt, als 1920x1080 mit Dreh-Markierung gespeichert, variable Bildrate. */
export const phoneClipProbe = {
  format: {
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: '56.900000',
    size: '144632096',
    bit_rate: '20334000',
  },
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      r_frame_rate: '30/1',
      avg_frame_rate: '6397500/213227',
      pix_fmt: 'yuv420p',
      color_space: 'bt709',
      color_transfer: 'bt709',
      color_primaries: 'bt709',
      side_data_list: [{side_data_type: 'Display Matrix', rotation: -90}],
    },
    {codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2},
  ],
};

/** Bereits geschnittener Export: 1080x1920, konstant 30 fps. */
export const constantRateProbe = {
  format: {format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '23.300000', size: '45055241', bit_rate: '15400000'},
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1080,
      height: 1920,
      r_frame_rate: '30/1',
      avg_frame_rate: '30/1',
      pix_fmt: 'yuv420p',
      color_space: 'bt709',
      color_transfer: 'bt709',
      color_primaries: 'bt709',
    },
    {codec_type: 'audio', codec_name: 'aac', sample_rate: '44100', channels: 2},
  ],
};
