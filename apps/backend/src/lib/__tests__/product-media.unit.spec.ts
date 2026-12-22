import { productMediaProblem } from "../product-media";

// Issue 733: an uploaded video and the 360° photos only from this shop's media storage.
const MEDIA = "https://media.shop.test";
const frames = (host: string) => Array.from({ length: 8 }, (_, i) => `${host}/360/f${i}.webp`);

describe("productMediaProblem", () => {
  it("lets YouTube and Vimeo through, and files from the media storage", () => {
    expect(productMediaProblem({ video_url: "https://youtu.be/dQw4w9WgXcQ" }, MEDIA)).toBeNull();
    expect(productMediaProblem({ video_url: "https://vimeo.com/123456789" }, MEDIA)).toBeNull();
    expect(
      productMediaProblem({ video_url: `${MEDIA}/v/demo.mp4`, view_360: frames(MEDIA) }, MEDIA),
    ).toBeNull();
    // Clearing needs no storage.
    expect(productMediaProblem({ video_url: "", view_360: [] }, undefined)).toBeNull();
  });

  it("a file that only starts like YouTube or Vimeo is a file, not a stream", () => {
    for (const video_url of ["https://vimeo.com/evil.mp4", "https://youtu.be/x/../evil.mp4"]) {
      expect(productMediaProblem({ video_url }, MEDIA)).toBe(
        "video_url: only files uploaded to this shop's media storage (media.shop.test)",
      );
    }
  });

  it("refuses another host, a path on the storefront and plain http", () => {
    expect(productMediaProblem({ video_url: "https://evil.test/demo.mp4" }, MEDIA)).toBe(
      "video_url: only files uploaded to this shop's media storage (media.shop.test)",
    );
    expect(productMediaProblem({ video_url: "/media/demo.mp4" }, MEDIA)).toContain("video_url");
    expect(
      productMediaProblem(
        { view_360: [...frames(MEDIA).slice(1), "http://media.shop.test/a.jpg"] },
        MEDIA,
      ),
    ).toContain("view_360.7");
    expect(
      productMediaProblem({ view_360: frames("https://media.shop.test.evil.test") }, MEDIA),
    ).toContain("view_360.0");
  });

  it("refuses uploaded files on an installation without media storage", () => {
    expect(productMediaProblem({ view_360: frames(MEDIA) }, undefined)).toContain("S3_FILE_URL");
  });
});
