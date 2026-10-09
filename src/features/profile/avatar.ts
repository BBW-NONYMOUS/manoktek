import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

/** Long side of the uploaded photo: sharp on the 192 px dashboard circle, small on mobile data. */
const SIZE = 512;

export type PhotoSource = 'camera' | 'library';

export type PickResult = { status: 'picked'; jpeg: Uint8Array } | { status: 'cancelled' } | { status: 'denied' };

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Let the user take or choose a photo, crop it square, and shrink it to a
 * ~50 KB JPEG ready for upload.
 */
export async function pickProfilePhoto(source: PhotoSource): Promise<PickResult> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { status: 'denied' };
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    shape: 'oval',
    quality: 1,
  };
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return { status: 'cancelled' };

  const resize =
    asset.width >= asset.height ? { width: Math.min(SIZE, asset.width) } : { height: Math.min(SIZE, asset.height) };
  const image = await ImageManipulator.manipulate(asset.uri).resize(resize).renderAsync();
  const saved = await image.saveAsync({ compress: 0.75, format: SaveFormat.JPEG, base64: true });
  if (!saved.base64) throw new Error('Could not read the photo');
  return { status: 'picked', jpeg: decodeBase64(saved.base64) };
}
