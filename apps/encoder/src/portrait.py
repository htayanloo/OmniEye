import base64


def portrait(cv, image, x, y, width, height):
    h, w = image.shape[:2]
    side = min(w, h, max(1, round(1.3 * max(width, height))))
    left = min(w-side, max(0, round(x + (width-side)/2)))
    top = min(h-side, max(0, round(y + (height-side)/2)))
    crop = image[top:top+side, left:left+side]
    small = cv.resize(crop, (112, 112), interpolation=cv.INTER_AREA)
    ok, jpeg = cv.imencode(".jpg", small, [cv.IMWRITE_JPEG_QUALITY, 82])
    if not ok:
        raise Rejected("thumbnail")
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


